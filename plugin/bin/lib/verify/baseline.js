// plugin/bin/lib/verify/baseline.js — baseline adjudication (#3043). When a
// check fails on a checkout with a known environment-specific failure baseline
// (a Windows dev checkout's separator/CRLF failures), this re-runs only the
// failing test files: at the base commit in a scratch detached worktree, and
// — for files existing at base but not proven failing there — once more in
// isolation at HEAD. A file failing at base is baseline; one passing in
// isolation at HEAD is flaky (a file whose full-run failure is wholly
// file-level — killed or timed out — included); the rest, including every
// file absent at base, are attributable. Fails closed: anything not classified
// with evidence (no extractable file, a failing entry naming no test file, a
// fail-fast skip, a spawn error, a base run with no numeric exit) is never
// "fails at base" — a base run counts only when its own log names the file as
// failing with every test that fails in it at HEAD, and a file is flaky only
// when its isolated log shows tests ran and passed. An isolated run that fails
// a test base does not cover gets one retry (#3111) before being called
// attributable — when the retry's own failures are covered by base (or it
// passes cleanly), the extra failure did not reproduce and is reported flaky
// instead. git and runOne are injected so the tests never touch a real repo;
// realGit is the CLI's seam.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { substituteFile, describePath } = require('./file-template');
const { toPosix } = require('../shared-primitives');
const { lstatType, canonicalRealpath, resolveWithin } = require('../path-guard');
const { ensureOwnDir } = require('../suite-slot');
const {
  sniffFamily, extractFailingFiles, countUnmatchedFailures, fileLevelFailures, failingTestsByFile, parseCounts, stripAnsi,
  specEntryCount, cancelledCount, testTree, timeoutEvidence,
} = require('./extract');

// #5150: the one scratch path a held suite slot owns — keyed by the repository (its git common
// dir, shared by every worktree) and the slot's lock dir, so holders of the same slot index under
// two lock dirs never share a path. Pure; callers pass both directories already canonical.
function slotScratchPath({ tmpdir, commonDir, slotBase, slot }) {
  const repoKey = crypto.createHash('sha256').update(`${commonDir}\n${slotBase}`).digest('hex').slice(0, 12);
  return path.join(tmpdir, 'ct-verify-base', repoKey, `slot-${slot}`, 'wt');
}

// `warn` and `rmSync` are injectable so a test can force a failed cleanup; `tmpdir` is where
// every scratch worktree is made, so a test can keep them out of the real temp dir.
// `locations` (#5773), when given, is `(cwd) -> { toplevel, commonDir }` and answers repoRoot() and
// slotWorktree's common dir in place of their own `git rev-parse`; the caller owns when that answer
// goes stale. Without it every call asks git, exactly as before.
function realGit(cwd, {
  warn = (line) => process.stderr.write(line), rmSync = fs.rmSync, tmpdir = os.tmpdir(), locations = null,
} = {}) {
  // `input`, when given, is piped to the child's stdin (the two batch-check
  // / hash-object calls below); every other call site passes none, and stdin
  // stays closed exactly as it did before `input` existed.
  // `env`, when given, replaces the inherited environment for that one call (headOf's ceiling).
  const git = (args, input, env) => String(execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: input === undefined ? ['ignore', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'], input, windowsHide: true,
    ...(env === undefined ? {} : { env }),
  })).trim();
  // Every worktree `git` currently has registered against this repo, as
  // absolute paths — read-only, so the caller can name a stale one without
  // ever sweeping it itself (#3064).
  const listWorktrees = () => {
    try {
      return [...git(['worktree', 'list', '--porcelain']).matchAll(/^worktree (.+)$/gm)].map((m) => m[1]);
    } catch { return []; }
  };
  // A fresh `ct-verify-base-*` parent of its own: every run without a held slot, and every run
  // whose slot path a guard refused.
  const freshWorktree = (sha) => {
    const parent = fs.mkdtempSync(path.join(tmpdir, 'ct-verify-base-'));
    const dir = path.join(parent, 'wt');
    try {
      git(['worktree', 'add', '--detach', dir, sha]);
    } catch (err) {
      // The caller never learns `dir` on a throw, so its cleanup cannot run — remove the parent here.
      try { rmSync(parent, { recursive: true, force: true }); } catch { /* best effort */ }
      throw err;
    }
    return dir;
  };
  // A registered worktree path in canonical form; one whose directory is gone keeps its basename
  // under its parent's canonical form, so a leftover whose checkout was deleted still matches.
  const canonicalListed = (listed) => {
    const real = canonicalRealpath(listed);
    if (real !== null) return real;
    const parent = canonicalRealpath(path.dirname(listed));
    return parent === null ? null : path.join(parent, path.basename(listed));
  };
  // #5150: the slot's stable path and whether a leftover sits there, or the reason it cannot be
  // used. Every guard runs before anything is removed, so a refusal removes nothing.
  const slotWorktree = (slot, slotBase) => {
    const base = slotBase === null ? null : canonicalRealpath(slotBase);
    if (base === null) return { reason: 'no-slot-lock-dir' };
    let commonDir = null;
    try {
      // The provider's commonDir is already absolute; path.resolve keeps an absolute path as is.
      const out = locations === null ? git(['rev-parse', '--git-common-dir']) : locations(cwd).commonDir;
      if (out !== '' && out !== null) commonDir = canonicalRealpath(path.resolve(cwd, out));
    } catch { /* not a repository: null */ }
    if (commonDir === null) return { reason: 'no-common-dir' };
    const root = path.join(tmpdir, 'ct-verify-base');
    try {
      ensureOwnDir(root);
    } catch (err) {
      return { reason: `root-unusable: ${String((err && err.message) || err)}` };
    }
    const dir = slotScratchPath({ tmpdir, commonDir, slotBase: base, slot });
    // A symlinked `<repo-key>` or `slot-<index>` resolves outside the root: refused before
    // anything is made, removed or checked out there — so `<repo-key>` is made and checked
    // alone before `slot-<index>` is made inside it.
    const slotDir = path.dirname(dir);
    let parent = null;
    for (const level of [path.dirname(slotDir), slotDir]) {
      try {
        fs.mkdirSync(level, { recursive: true, mode: 0o700 });
      } catch (err) {
        return { reason: `slot-dir-unusable: ${String((err && err.message) || err)}` };
      }
      parent = resolveWithin(level, root);
      if (parent === null) return { reason: 'parent-outside-root' };
    }
    const target = path.join(parent, path.basename(dir));
    const leaf = lstatType(dir).type;
    const registered = listWorktrees().some((listed) => canonicalListed(listed) === target);
    // The parent is proven inside the root, so the leaf alone decides: a symlinked or file `wt`
    // is never removed through.
    if (leaf !== 'missing' && leaf !== 'directory') return { reason: 'leftover-not-a-directory' };
    return { dir, leftover: registered || leaf !== 'missing' };
  };
  return {
    repoRoot: () => {
      const toplevel = locations === null ? null : locations(cwd).toplevel;
      // No answer from the provider (not a work tree): ask git, so the error text is git's own.
      return toplevel === null ? git(['rev-parse', '--show-toplevel']) : toplevel;
    },
    resolveCommit: (ref) => {
      // --end-of-options: a ref spelled like a flag is a (non-existent) ref, never a git option.
      try { return git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]) || null; } catch { return null; }
    },
    // #5150: the sha a checkout's HEAD is at, or null on any failure (a missing directory, not a
    // checkout) — a base-side run counts as evidence only while the scratch is at the base sha.
    // The ceiling stops git at `dir`: a half-removed scratch never reads an enclosing repo's HEAD.
    headOf: (dir) => {
      try {
        return git(['-C', dir, 'rev-parse', '--verify', 'HEAD'], undefined, { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) }) || null;
      } catch { return null; }
    },
    // `git merge-base --is-ancestor`: exit 0 → true, exit 1 → false; any
    // other failure throws (the caller's adjudication-error path), never a
    // guessed answer.
    isAncestor: (a, b) => {
      try { git(['merge-base', '--is-ancestor', a, b]); return true; } catch (err) {
        if (err && err.status === 1) return false;
        throw err;
      }
    },
    // `git merge-base`: the full SHA of the best common ancestor of `a` and
    // `b`, or null on exit 1 (no common ancestor) — the caller fails closed on
    // null rather than guessing a base. Any other failure throws, like
    // isAncestor's (the caller's adjudication-error path) (#3810).
    mergeBase: (a, b) => {
      try { return git(['merge-base', '--end-of-options', a, b]) || null; } catch (err) {
        if (err && err.status === 1) return null;
        throw err;
      }
    },
    // Whether this checkout is a shallow clone — false on any error, since it
    // only words a refusal that is already fail-closed (#3810).
    isShallow: () => {
      try { return git(['rev-parse', '--is-shallow-repository']) === 'true'; } catch { return false; }
    },
    // Existence-at-base and sameness-at-base for every `files` entry (each a
    // repo-root-relative path) in two spawns total, however many files there
    // are: one `cat-file --batch-check` for the base blob sha (a missing
    // object reports `<input> missing`, never a sha), and one
    // `hash-object --stdin-paths` for the working-tree blob (clean filters
    // applied per path, same as `--path=<file>` would, so a CRLF checkout of
    // an unchanged LF file still matches). `root` is passed in rather than
    // re-resolved — the caller already holds it from its own repoRoot() call.
    // A file absent from the working tree is never handed to hash-object —
    // fs.existsSync is not a git spawn, and one missing path would otherwise
    // fail the whole batch, not just that file.
    batchBaseInfo: (sha, files, root) => {
      const result = new Map();
      if (files.length === 0) return result;
      const checkOut = git(['cat-file', '--batch-check=%(objectname)'], `${files.map((f) => `${sha}:${f}`).join('\n')}\n`).split('\n');
      const atBaseSha = files.map((_, i) => {
        const line = checkOut[i] || '';
        return /missing$/.test(line) ? null : line.trim();
      });
      const onDisk = files.map((f) => fs.existsSync(path.join(root, f)));
      const hashable = files.filter((f, i) => atBaseSha[i] !== null && onDisk[i]);
      const hashes = new Map();
      if (hashable.length > 0) {
        const hashOut = git(['hash-object', '--stdin-paths'], `${hashable.map((f) => path.join(root, f)).join('\n')}\n`).split('\n');
        hashable.forEach((f, i) => hashes.set(f, (hashOut[i] || '').trim()));
      }
      files.forEach((f, i) => {
        const exists = atBaseSha[i] !== null;
        result.set(f, { exists, same: exists && hashes.get(f) === atBaseSha[i] });
      });
      return result;
    },
    // Whether `rel` (a relativized, forward-slash path from a log) names a
    // file inside the checkout at `dir` (#3153). A path that relativize()
    // left absolute, or one with a `..` segment anywhere (a log can name
    // `tests/../../x` verbatim), is never inside it.
    inCheckout: (dir, rel) => !path.posix.isAbsolute(rel) && !/^[A-Za-z]:/.test(rel)
      && !rel.split('/').includes('..') && fs.existsSync(path.join(dir, rel)),
    // #5150: with a held slot (`slot` its index, `slotBase` its lock dir) the checkout goes to the
    // slot's stable path, clearing a leftover a killed run on this slot left there (`reused`).
    // A guard that refuses that path warns once and falls back to a fresh path, recording why
    // in `fallback`; without a slot it is the fresh path, silently.
    addWorktree: (sha, { slot = null, slotBase = null } = {}) => {
      if (slot === null) return { dir: freshWorktree(sha), reused: false };
      const chosen = slotWorktree(slot, slotBase);
      if (chosen.reason !== undefined) {
        warn(`verify.js: baseline scratch: the per-slot path is unavailable (${chosen.reason}) — using a fresh ct-verify-base-* path for this run\n`);
        return { dir: freshWorktree(sha), reused: false, fallback: chosen.reason };
      }
      const { dir, leftover } = chosen;
      if (leftover) {
        try { git(['worktree', 'remove', '--force', dir]); } catch { /* best effort — rm below */ }
        try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
        try { git(['worktree', 'prune']); } catch { /* best effort */ }
      }
      try {
        git(['worktree', 'add', '--detach', dir, sha]);
      } catch (err) {
        // The caller never learns `dir` on a throw; `slot-<index>/` stays for the next run.
        try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
        throw err;
      }
      return { dir, reused: leftover };
    },
    // Never silent: a scratch that survives every attempt is named on stderr
    // with the manual cleanup command. No startup sweep — it could delete a
    // sibling session's live scratch. A fresh path's `ct-verify-base-*` parent
    // goes with it; a slot path's `slot-<index>/` stays (#5150).
    removeWorktree: (dir) => {
      try { git(['worktree', 'remove', '--force', dir]); } catch { /* best effort — rm below */ }
      const owned = path.basename(path.dirname(dir)).startsWith('ct-verify-base-') ? path.dirname(dir) : dir;
      try { rmSync(owned, { recursive: true, force: true }); } catch { /* best effort */ }
      try { git(['worktree', 'prune']); } catch { /* best effort */ }
      if (fs.existsSync(dir)) {
        warn(`verify.js: could not remove the baseline scratch worktree ${dir} — remove it manually: git worktree remove --force ${dir}\n`);
      }
    },
    listWorktrees,
  };
}

// A stale `ct-verify-base-*` scratch worktree left behind by an uncatchable
// kill (Windows TerminateProcess; or, pre-#3064, any POSIX signal) is named
// by the caller, never swept here — a sibling session's own live scratch
// worktree looks identical to `git worktree list`, so removing it
// automatically risks deleting work that is still in flight.
function findStaleBaselineWorktrees(listWorktrees) {
  return listWorktrees().filter((dir) => path.basename(path.dirname(dir)).startsWith('ct-verify-base-'));
}

// The same `/` → `+` log-name slug flaky.js's retryLogName uses, so two
// files never share a log path.
function slug(file) { return file.replace(/[\\/]/g, '+'); }

// After any rejection no worker takes a further item, and the first error is
// thrown only once every in-flight item has settled — so the caller's `finally`
// (scratch-worktree removal) never races a sibling still spawning into it.
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  let failed = false;
  let firstError;
  const worker = async () => {
    while (!failed && next < items.length) {
      const k = next++;
      try {
        out[k] = await fn(items[k], k);
      } catch (err) {
        if (!failed) { failed = true; firstError = err; }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  if (failed) throw firstError;
  return out;
}

// Multiset containment: every HEAD failing test name (repeats counted) is
// among the base's for the same file. An unparsed (null) or empty HEAD list
// is never covered.
function coveredBy(headNames, baseNames) {
  if (headNames.length === 0) return false;
  const left = new Map();
  baseNames.forEach((n) => left.set(n, (left.get(n) || 0) + 1));
  return headNames.every((n) => {
    if (n === null || !left.get(n)) return false;
    left.set(n, left.get(n) - 1);
    return true;
  });
}

// Whether Node's module resolution from `dir` would find a node_modules
// directory: at `dir` itself or any ancestor up to the filesystem root.
function hasNodeModulesUpward(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    try { if (fs.statSync(path.join(d, 'node_modules')).isDirectory()) return true; } catch { /* absent */ }
    if (path.dirname(d) === d) return false;
  }
}

// `a` minus `b`, as multisets, in `a`'s order.
function multisetMinus(a, b) {
  const left = new Map();
  b.forEach((n) => left.set(n, (left.get(n) || 0) + 1));
  return a.filter((n) => {
    if (!left.get(n)) return true;
    left.set(n, left.get(n) - 1);
    return false;
  });
}

// #3723: the tests behind an attributable file — report-only, never read by
// the verdict. Identity is the suite path `testTree` keys by (outermost suite
// first, names byte-for-byte), never a leaf name — except for a file absent at
// base, where only the full run's leaf names exist (each a one-element path;
// `headTests` is `ownOnly`, so a TAP parent failing only through a child is
// not counted).
// `absentAtBase` is the attributed paths found nowhere in the base tree (null
// when the base run passed and so read no tree). Returns null whenever the
// per-test identity is unknown: "cannot classify", never a partial answer.
function attributedTestsOf({ atBase, headTests, baseRun, ev, isoText, isoFamily }) {
  if (!atBase) {
    if (headTests.length === 0 || headTests.includes(null)) return null;
    const tests = headTests.map((n) => [n]);
    return { tests, headFailing: tests.length, baseFailing: 0, absentAtBase: [...tests] };
  }
  if (isoText === null || isoFamily === null) return null;
  const isoTree = testTree(isoText, isoFamily);
  if (!isoTree.wellFormed || isoTree.failed.length === 0) return null;
  if (baseRun && baseRun.exitCode === 0) {
    const iso = isoTree.failed.map((p) => JSON.parse(p));
    return { tests: iso, headFailing: iso.length, baseFailing: 0, absentAtBase: null };
  }
  if (!ev || !ev.tree.wellFormed) return null;
  const tests = multisetMinus(isoTree.failed, ev.tree.failed);
  if (tests.length === 0) return null;
  return {
    tests: tests.map((p) => JSON.parse(p)),
    headFailing: isoTree.failed.length,
    baseFailing: ev.tree.failed.length,
    absentAtBase: tests.filter((p) => !ev.tree.paths.has(p)).map((p) => JSON.parse(p)),
  };
}

// Node's own runner-level error diagnostics — an uncaught error from async
// work that outlived its test, and the like. Node reports them as a separate
// file-level failure only when no test in the file failed, so beside any
// failing test they are visible here and nowhere else.
// (TAP prints a test's own console output as `# …` lines, so a bare
// `# Error:` is not Node's; the phrase is in every variant of its diagnostic.)
const RUNNER_ERROR_RE = /^ℹ Error: |generated asynchronous activity after the test ended/m;

// The family of a single-file log that accounts for its whole failure — spec
// or tap, counts parsed, nothing cancelled, no runner-level error diagnostic,
// every failing entry naming a test file, and (spec) entries adding up to
// `ℹ fail` — else null.
function accountedFamily(text, scope) {
  const family = sniffFamily(text);
  if (family !== 'spec' && family !== 'tap') return null;
  if (RUNNER_ERROR_RE.test(text)) return null;
  const counts = parseCounts(text, family);
  if (counts === null || cancelledCount(text, family) !== 0) return null;
  if (countUnmatchedFailures(text, family, scope) > 0) return null;
  if (family === 'spec' && specEntryCount(text) !== counts.fail) return null;
  return family;
}

// A single-file log with every run-specific detail removed: the checkout
// root (each spelling — forward slashes, backslashes, YAML-doubled
// backslashes) and every duration, including the run summary's own (spec
// `ℹ duration_ms`, TAP `# duration_ms`). Two runs of the same file that fail
// the same way produce the same text.
function normalizeLog(text, roots) {
  let out = text.replace(/\r$/gm, '');
  for (const root of roots) {
    // Either input spelling, on any host — not toPosix, which is a no-op on POSIX (#3317).
    const fwd = root.replace(/\\/g, '/').replace(/\/+$/, '');
    const back = fwd.replace(/\//g, '\\');
    for (const spelling of [back.replace(/\\/g, '\\\\'), back, fwd]) out = out.split(spelling).join('<ROOT>');
  }
  return out.replace(/\(\d[\d.]*ms\)/g, '(ms)').replace(/^ℹ duration_ms .*$/gm, '').replace(/^# duration_ms .*$/gm, '').replace(/duration_ms: .*$/gm, '');
}

function readLog(logPath) {
  try { return stripAnsi(fs.readFileSync(logPath, 'utf8')); } catch { return null; }
}

// #3167: realpath a directory before it is ever compared against a node
// --test log's own printed paths. On macOS `os.tmpdir()` — and so the
// `--baseline` scratch worktree created under it — can sit behind a symlink
// (`/var` -> `/private/var`), while node reports the real path.
// `extract.js`'s `relativize()` does a plain string-prefix compare, so a
// symlinked dir never matches and every file under it is misclassified
// `attributable`. Fails open to the original value — tests pass
// non-existent paths (`/repo`, `/scratch`) that cannot be resolved.
function tryRealpath(dir) {
  try { return fs.realpathSync(dir); } catch { return dir; }
}

// The ineligible reason for a HEAD-side failing entry that named a real test
// file — just one absent from this checkout — rather than naming no test
// file at all (#3153 final-review finding 2).
function absentFromCheckoutReason(n, checkName) {
  return `absent-from-checkout: ${n} failing ${n === 1 ? 'entry names' : 'entries name'} only paths absent from the checkout in ${checkName}`;
}

// Conventional process exit codes for an unhandled signal (128 + signal
// number) — what every shell and CI runner already expects a killed process
// to report (#3064).
const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };

// #5150: the back-off reasons `concurrency.reason` carries, defined once so the sites that set them
// in adjudicate() and backOffRan() below, which reads them, cannot drift apart.
const TIMEOUT_EVIDENCE_REASON = 'timeout-evidence: '; // followed by the check's name
const PHASE_TIMEOUT_REASON = { baseline: 'phase-timeout: baseline', isolated: 'phase-timeout: isolated' };
// The phases a back-off from the declared reruns governs — every phase for evidence on a
// failing check, only the phases after the one that timed out for a phase timeout.
const BACKED_OFF_PHASES = {
  [PHASE_TIMEOUT_REASON.baseline]: ['isolated', 'retry'],
  [PHASE_TIMEOUT_REASON.isolated]: ['retry'],
};
// Whether a result's `concurrency` record shows a back-off that some phase actually ran under
// (a non-null `used`): the condition for verify.js's back-off stdout line.
function backOffRan(concurrency) {
  if (!concurrency || typeof concurrency.reason !== 'string' || !concurrency.used) return false;
  const phases = concurrency.reason.startsWith(TIMEOUT_EVIDENCE_REASON)
    ? ['baseline', 'isolated', 'retry'] : BACKED_OFF_PHASES[concurrency.reason];
  return Boolean(phases) && phases.some((phase) => concurrency.used[phase] !== null);
}

async function adjudicate({
  checks, baselineCmds, base, baseSha, cwd = null, logDir, runOne, spawnImpl, now = Date.now,
  envOf = () => null, timeoutOf = () => null, fileTimeoutOf = timeoutOf, git, env = process.env, computeFixed = true,
  platform = process.platform,
  // #5150: the declared rerun limit — null (undeclared) runs one rerun at a time. A declared limit
  // above 1 drops to 1 for every later phase once timeout evidence appears (a failing check's own
  // log, or a rerun's), because load-induced timeouts are what concurrency causes.
  concurrency = null,
  // #5150: project-declared substrings counted as timeout evidence beside the runner's own markers.
  timeoutPatterns = [],
  // #5119: takes the full-lane suite slot and returns it as `{ index, base }` (null when none was
  // taken). Called at most once, just before the first rerun spawns, never when nothing will; the
  // caller releases.
  takeSlot = () => null,
}) {
  // #5150: any other limit would run silently wrong (NaN spawns nothing), so it throws — the
  // caller's adjudication-error path, like every other adjudicator failure.
  if (concurrency !== null && !(Number.isInteger(concurrency) && concurrency >= 1)) {
    throw new TypeError(`concurrency must be null or a positive integer, got ${typeof concurrency} ${String(concurrency)}`);
  }
  const header = { base, baseSha };
  const ineligible = (reason) => ({ ...header, eligible: false, reason });
  const work = [];
  const acceptedChecks = [];
  let evidenceCheck = null;
  const headDir = tryRealpath(cwd || process.cwd());
  // Every log is read against the checkout it ran in, and only a path present
  // there names a failing file (#3153).
  const at = (dir) => ({ cwd: dir, exists: (rel) => git.inCheckout(dir, rel) });
  for (const c of checks.filter((x) => x.skipped || x.exitCode !== 0)) {
    if (c.skipped) return ineligible(`${c.name} skipped (${c.skipped})`);
    if (c.spawnError !== undefined) return ineligible(`${c.name} could not spawn`);
    if (typeof c.exitCode !== 'number') return ineligible(`${c.name} exited without a numeric code`);
    const template = baselineCmds.get(c.name);
    if (!template) return ineligible(`no --baseline-cmd for failing check ${c.name}`);
    const text = readLog(c.logPath);
    if (text === null) return ineligible(`${c.name} log unreadable`);
    const family = sniffFamily(text);
    const files = extractFailingFiles(text, family, at(headDir));
    if (files.length === 0) {
      // When dropping `exists` alone would have named a file, every entry
      // here did name a test file — just one absent from this checkout, not
      // "no test file" (#3153 final-review finding 2).
      if (extractFailingFiles(text, family, { cwd: headDir }).length > 0) {
        return ineligible(absentFromCheckoutReason(countUnmatchedFailures(text, family, at(headDir)), c.name));
      }
      return ineligible(`no-parse: no failing test file extractable from ${c.name}`);
    }
    // The failing-file list must account for the whole failure. Only spec
    // and tap have a guard that proves it; their summary counts must parse
    // (a truncated log has none).
    if (family !== 'spec' && family !== 'tap') {
      return ineligible(`${c.name} output family ${family} has no failure-accounting guard`);
    }
    const counts = parseCounts(text, family);
    if (counts === null) {
      return ineligible(`${c.name} summary counts unparsed (family ${family}) — log truncated or unrecognized`);
    }
    // A failing entry extractFailingFiles dropped means `files` is an
    // undercount — classifying the rest could return `pass` over a failure
    // nothing adjudicated.
    const unmatched = countUnmatchedFailures(text, family, at(headDir));
    if (unmatched > 0) {
      // Same distinction as above: when dropping `exists` alone would have
      // matched every entry, the gap is entirely paths absent from this
      // checkout, not entries naming no test file (#3153 finding 2).
      if (countUnmatchedFailures(text, family, { cwd: headDir }) === 0) {
        return ineligible(absentFromCheckoutReason(unmatched, c.name));
      }
      return ineligible(`unclassified failure(s): ${unmatched} failing ${unmatched === 1 ? 'entry names' : 'entries name'} no test file in ${c.name}`);
    }
    if (family === 'spec') {
      // The spec reporter lists a cancelled test (a timeout under load) in the
      // failing section while `ℹ fail` excludes it, so the full run's entries
      // add up to fail + cancelled. A cancelled HEAD test is then held to the
      // usual evidence: it fails at base, or shows its own pass in isolation.
      const entries = specEntryCount(text);
      const cancelled = cancelledCount(text, family) || 0;
      if (entries !== counts.fail + cancelled) {
        const accounted = cancelled ? `ℹ fail ${counts.fail} + ℹ cancelled ${cancelled}` : `ℹ fail ${counts.fail}`;
        return ineligible(`${c.name} failing entries (${entries}) do not account for ${accounted}`);
      }
    }
    acceptedChecks.push(c);
    if (evidenceCheck === null && (c.timedOut || timeoutEvidence(text, family, timeoutPatterns) !== null)) evidenceCheck = c.name;
    const headFileLevel = fileLevelFailures(text, family, at(headDir));
    const headTests = failingTestsByFile(text, family, at(headDir));
    const headLocated = failingTestsByFile(text, family, { ...at(headDir), located: true });
    const headOwnTests = failingTestsByFile(text, family, { ...at(headDir), ownOnly: true });
    for (const file of files) {
      const subst = substituteFile(template, file, { platform });
      if (!subst.ok) return ineligible(`${c.name} failing file ${describePath(file)} cannot be handed to the shell safely (${subst.reason})`);
      work.push({
        check: c.name, file, command: subst.command,
        headFileLevel: headFileLevel.has(file), headTests: headTests.get(file) || [], headLocated: headLocated.get(file) || [],
        headOwnTests: headOwnTests.get(file) || [],
      });
    }
  }

  // A --cwd subdir: failing files are relative to it, so the base-side path
  // and cwd are offset by the same subdir (Review Focus 5). A --cwd that does
  // not sit under git's own toplevel spelling (a junction, a subst drive, an
  // 8.3 name) would put the base-side run outside the scratch worktree —
  // possibly onto HEAD's own tree — so it is never adjudicated.
  // Realpath'd like headDir (#3167), or a symlinked toplevel spelling would
  // put an ordinary in-repo cwd outside the repository root.
  const root = tryRealpath(git.repoRoot());
  const sub = toPosix(path.relative(root, headDir));
  if (sub === '..' || sub.startsWith('../') || path.isAbsolute(sub)) {
    return ineligible(`working directory ${headDir} does not resolve under the repository root ${root}`);
  }
  const repoRel = (file) => (sub ? `${sub}/${file}` : file);
  // One batched call for every failing file's existence-at-base and
  // sameness-at-base, instead of up to four per-file git spawns (#3070) — the
  // repo root above is passed straight through rather than resolved again.
  const baseInfo = git.batchBaseInfo(baseSha, work.map((w) => repoRel(w.file)), root);
  const atBase = work.map((w) => baseInfo.get(repoRel(w.file)).exists);
  const unchanged = work.map((w) => baseInfo.get(repoRel(w.file)).same);
  let scratch = null;
  // #5150: whether addWorktree cleared a leftover at the slot path, and why it fell back, if it did.
  let scratchReused = false;
  let scratchFallback;
  let signalHandlers = [];
  // #3063: a single-file run bounds at the same timeout as the check's own
  // full-suite --cmd-timeout (a generous bound — one file should finish
  // well inside the budget the whole suite gets) when the caller declared
  // one; absent a declared timeout this stays null, unchanged from before.
  // #5685: fileTimeoutOf (the --baseline-timeout bound) overrides it for these
  // per-file runs; it defaults to timeoutOf.
  const run = (w, kind, dir) => runOne({
    name: `${w.check}-${kind}-${slug(w.file)}`, command: w.command, logDir, spawnImpl, now, cwd: dir,
    env: envOf(w.check), timeout: fileTimeoutOf(w.check),
  });
  const headResolvesDeps = Boolean(env.NODE_PATH) || hasNodeModulesUpward(headDir);
  // #5119: every rerun below needs a failing file present at base — its base run, its isolated
  // HEAD run, a retry of that, the base full run — so with none nothing spawns and no slot is
  // taken. Taken before the signal handlers below exist, so a signal during the wait exits by
  // default and leaves no scratch worktree behind.
  // The slot this process took, as `{ index, base }` — its index and the lock dir it was taken
  // under — which together pick the scratch worktree's stable path (#5150). Only what takeSlot
  // returns sets it, so a stable path is never used without the slot that makes it exclusive;
  // null keeps a fresh ct-verify-base-* path.
  let slot = null;
  if (atBase.some(Boolean)) {
    const taken = takeSlot();
    if (taken !== null && taken !== undefined) slot = taken;
  }
  try {
    if (atBase.some(Boolean)) {
      // While the scratch worktree exists, a Ctrl-C or kill removes it
      // before exiting with the signal's conventional code (128 + signal
      // number) — otherwise the process ends before the `finally` below
      // ever runs, leaving the worktree and its checkout behind with no
      // trace (#3064). Registered before addWorktree, not after: git
      // registers the worktree before its synchronous call returns, and a
      // signal landing in that gap would otherwise take the default action.
      // With a listener installed, Node defers the signal until the sync call
      // returns, so `scratch` is already set when the handler runs.
      // Deregistered in `finally` either way, so a clean completion never
      // leaks a listener into the next adjudicate() call in the same process.
      signalHandlers = Object.entries(SIGNAL_EXIT_CODES).map(([sig, code]) => [sig, () => { if (scratch) git.removeWorktree(scratch); process.exit(code); }]);
      for (const [sig, handler] of signalHandlers) process.on(sig, handler);
      // Realpath'd like headDir (#3167): addWorktree may return a symlinked path.
      const added = git.addWorktree(baseSha, { slot: slot === null ? null : slot.index, slotBase: slot === null ? null : slot.base });
      scratch = tryRealpath(added.dir);
      scratchReused = added.reused;
      scratchFallback = added.fallback;
    }
    const baseDir = scratch && (sub ? path.join(scratch, ...sub.split('/')) : scratch);
    // #5150: the limit each phase's pool runs under, lowered to 1 for good by timeout evidence.
    let limit = concurrency === null ? 1 : concurrency;
    let reason = concurrency === null ? 'default-serial' : 'declared';
    if (limit > 1 && evidenceCheck !== null) { limit = 1; reason = `${TIMEOUT_EVIDENCE_REASON}${evidenceCheck}`; }
    // A rerun's own log carrying timeout evidence is that phase timing out, like a process timeout.
    const timedOutRun = (r) => {
      if (!r) return false;
      if (r.timedOut) return true;
      const log = readLog(r.logPath);
      return log !== null && timeoutEvidence(log, sniffFamily(log), timeoutPatterns) !== null;
    };
    // #5150: every base-side run (each per-file rerun and each base full run) goes through here. It
    // counts as evidence only when the scratch's HEAD is the base sha both just before it spawns and
    // once it settles — a sibling's cleanup may replace the checkout at a shared path at any moment.
    // Otherwise nothing of the run is kept — not even a clean exit, which would read as "passes at
    // base" — only a `moved` marker with no exit code, and a run that never started is not spawned.
    let scratchMoved = false;
    // Whether any base-side run got past the check before it — `used.baseline` counts spawns only.
    let baseSpawned = false;
    const runAtBase = async (args) => {
      const refused = () => { scratchMoved = true; return { moved: true, exitCode: null }; };
      if (git.headOf(scratch) !== baseSha) return refused();
      baseSpawned = true;
      const r = await runOne(args);
      return git.headOf(scratch) !== baseSha ? refused() : r;
    };
    const used = { baseline: null, isolated: null, retry: null };
    const baseRuns = await pool(work, limit, (w, k) => (atBase[k] ? runAtBase({
      name: `${w.check}-baseline-${slug(w.file)}`, command: w.command, logDir, spawnImpl, now, cwd: baseDir,
      env: envOf(w.check), timeout: fileTimeoutOf(w.check),
    }) : null));
    if (baseSpawned) used.baseline = limit;
    if (limit > 1 && baseRuns.some(timedOutRun)) { limit = 1; reason = PHASE_TIMEOUT_REASON.baseline; }
    // A numeric non-zero exit alone proves nothing (a typo'd template, a scratch
    // tree with no node_modules and a shell syntax error all exit non-zero):
    // the base run's own log must name this very file as failing, under the
    // same accounting guards as HEAD's, with nothing cancelled and no failure
    // that timed out or was cancelled (it did not finish — no evidence; the
    // whole base log is then unproven). `located` keys each failure by its
    // failing site (`name@line:col`, file-level ones included). `qualified`
    // is the base tree's failing points by suite path, kept only when that
    // path is unique in the tree — and none at all from a malformed tree.
    const baseEv = baseRuns.map((r, k) => {
      if (r === null || typeof r.exitCode !== 'number' || r.exitCode === 0) return null;
      const text = readLog(r.logPath);
      if (text === null) return null;
      const family = accountedFamily(text, at(baseDir));
      if (family === null) return null;
      const file = work[k].file;
      const located = failingTestsByFile(text, family, { ...at(baseDir), located: true }).get(file);
      const conclusive = failingTestsByFile(text, family, { ...at(baseDir), conclusiveOnly: true }).get(file);
      if (!located || !conclusive || conclusive.length !== located.length) return null;
      const tree = testTree(text, family);
      const qualified = tree.wellFormed ? tree.failed.filter((p) => tree.paths.get(p) === 1) : [];
      return { text, located, qualified, tree, fileLevel: fileLevelFailures(text, family, at(baseDir)).has(file) };
    });
    // Every file present at base takes one isolated HEAD run. A file absent
    // at base is new on this branch: attributable outright — an isolated pass
    // must never let a flaky verdict cover a new file.
    const headRuns = await pool(work, limit, (w, k) => (atBase[k] ? run(w, 'isolated', cwd) : null));
    if (headRuns.some(Boolean)) used.isolated = limit;
    if (limit > 1 && headRuns.some(timedOutRun)) { limit = 1; reason = PHASE_TIMEOUT_REASON.isolated; }
    // A test file that does not load at all has no tests to compare, so it is
    // baseline only when it is wholly file-level at base and in the full run,
    // unchanged, failing at the same sites (a load failure at 1:1 never covers
    // a file-scoped hook failure), and its isolated HEAD log is the base log
    // once roots and durations are removed — the same error, not merely the
    // same site. A scratch worktree carries no untracked dependencies, so a
    // load failure there is not distinguishable from a missing install: it
    // counts only when HEAD resolves no dependencies either — Node's own
    // resolution: no node_modules at the HEAD directory or any ancestor, and
    // no NODE_PATH (inherited or the check's own --cmd-env).
    const failsToLoadAtBase = (k) => {
      const ev = baseEv[k];
      const r = headRuns[k];
      if (!ev || !ev.fileLevel || !work[k].headFileLevel || !unchanged[k] || !coveredBy(work[k].headLocated, ev.located)) return false;
      if (headResolvesDeps || (envOf(work[k].check) || {}).NODE_PATH) return false;
      if (!r || typeof r.exitCode !== 'number' || r.exitCode === 0) return false;
      const text = readLog(r.logPath);
      return text !== null && normalizeLog(text, [root]) === normalizeLog(ev.text, [scratch]);
    };
    // A full-run failing test passed in the isolated log only when its leaf
    // name occurs there exactly once and that once is a pass. Absence is no
    // evidence: a test that never ran (killed mid-file, skipped, filtered out)
    // proves nothing.
    const passedIn = (tree) => (n) => n !== null && tree.all.get(n) === 1 && tree.passed.get(n) === 1;
    // Flaky is symmetric evidence: the isolated run exited 0, its log accounts
    // for itself (nothing cancelled), tests actually ran and passed (an
    // all-skipped run is not clean — `echo {file}` proves nothing), and every
    // test that failed in the full run shows its own pass there. A wholly
    // file-level full-run failure (a killed or timed-out child — the spec
    // reporter cannot tell which) names no test to show a pass for, so the
    // clean isolated run is the evidence (#4424).
    const ranCleanly = (r, k) => {
      if (!r || r.exitCode !== 0) return false;
      const text = readLog(r.logPath);
      if (text === null) return false;
      const family = accountedFamily(text, at(headDir));
      if (family === null) return false;
      const counts = parseCounts(text, family);
      if (!(counts.tests > 0 && counts.pass > 0 && counts.fail === 0)) return false;
      const tree = testTree(text, family);
      if (!tree.wellFormed) return false;
      if (work[k].headFileLevel) return true;
      return work[k].headTests.length > 0 && work[k].headTests.every(passedIn(tree));
    };
    // Baseline after an isolated HEAD run: the isolated log (same accounting
    // guards, nothing cancelled, naming only this file, never a file-level
    // failure) fails only tests that also fail at base — compared by suite
    // path (`X > works`) between the two single-file trees, its failing leaf
    // names each unique — and every full-run failure it did not reproduce
    // shows its own pass there. Returns {log, waived} or null.
    const baselineInIsolation = (r, k) => {
      if (!r || typeof r.exitCode !== 'number' || r.exitCode === 0 || !baseEv[k]) return null;
      const text = readLog(r.logPath);
      if (text === null) return null;
      const family = accountedFamily(text, at(headDir));
      if (family === null) return null;
      const file = work[k].file;
      const files = extractFailingFiles(text, family, at(headDir));
      if (files.length !== 1 || files[0] !== file) return null;
      if (fileLevelFailures(text, family, at(headDir)).has(file)) return null;
      const tree = testTree(text, family);
      if (!tree.wellFormed) return null;
      const isoNames = failingTestsByFile(text, family, at(headDir)).get(file);
      if (!isoNames || !isoNames.every((n) => n !== null && tree.all.get(n) === 1)) return null;
      if (!tree.failed.every((p) => tree.paths.get(p) === 1) || !coveredBy(tree.failed, baseEv[k].qualified)) return null;
      const waived = multisetMinus(work[k].headTests, isoNames);
      if (!waived.every(passedIn(tree))) return null;
      return { log: r.logPath, waived };
    };
    // #3111: an isolated HEAD run that fails a test base does not cover would
    // otherwise be attributable outright — but that extra failure may itself
    // be a one-off flake rather than a real regression. Re-run the file once
    // more in isolation before finalizing that verdict; when the retry's own
    // failing set is covered by base (or the retry passes cleanly), the
    // extra failure did not reproduce, so report it flaky instead.
    // Each HEAD verdict is computed once here and reused below — both to
    // decide `needsRetry` and to classify `work` — rather than re-running the
    // same check twice per file.
    const headLoadFail = work.map((w, k) => failsToLoadAtBase(k));
    const headRanClean = headRuns.map((r, k) => ranCleanly(r, k));
    const headBaselineIso = headRuns.map((r, k) => baselineInIsolation(r, k));
    const needsRetry = work.map((w, k) => (
      Boolean(headRuns[k]) && typeof headRuns[k].exitCode === 'number' && headRuns[k].exitCode !== 0
      && !headLoadFail[k] && !headRanClean[k] && !headBaselineIso[k]
    ));
    const retryRuns = await pool(work, limit, (w, k) => (needsRetry[k] ? run(w, 'isolated-retry', cwd) : null));
    if (retryRuns.some(Boolean)) used.retry = limit;
    const baselineFailing = [];
    const flakyPassed = [];
    const flakyLogs = {};
    const baselineIsolated = {};
    const attributable = [];
    const attributedTests = {};
    const failingByCheck = {};
    // #3063 AC2: a per-file base/isolated run that times out is no evidence
    // either way — `exitCode: null` already routes it to `attributable`
    // below via every classifier's own numeric-exitCode guard; this just
    // remembers which attributable files got there because of a timeout,
    // so the caller can name it on stdout instead of a bare file list.
    const timedOut = [];
    work.forEach((w, k) => {
      (failingByCheck[w.check] = failingByCheck[w.check] || []).push(w.file);
      if ((baseRuns[k] && baseRuns[k].timedOut) || (headRuns[k] && headRuns[k].timedOut)
        || (retryRuns[k] && retryRuns[k].timedOut)) timedOut.push(w.file);
      if (headLoadFail[k]) { baselineFailing.push(w.file); return; }
      if (headRanClean[k]) { flakyPassed.push(w.file); flakyLogs[w.file] = headRuns[k].logPath; return; }
      if (headBaselineIso[k]) { baselineFailing.push(w.file); baselineIsolated[w.file] = headBaselineIso[k]; return; }
      if (needsRetry[k] && (ranCleanly(retryRuns[k], k) || baselineInIsolation(retryRuns[k], k))) {
        flakyPassed.push(w.file); flakyLogs[w.file] = retryRuns[k].logPath; return;
      }
      try {
        const isoText = headRuns[k] ? readLog(headRuns[k].logPath) : null;
        const attributed = attributedTestsOf({
          atBase: atBase[k], headTests: w.headOwnTests, baseRun: baseRuns[k], ev: baseEv[k], isoText,
          isoFamily: isoText === null ? null : accountedFamily(isoText, at(headDir)),
        });
        if (attributed) attributedTests[w.file] = attributed;
      } catch { /* fail open: no entry */ }
      attributable.push(w.file);
    });
    // #3313: files that fail at base but pass at HEAD. Per-file adjudication
    // never runs those at base, so each failing check takes one full-command
    // run in the scratch worktree — only once some file is proven failing at
    // base (a scratch worktree then exists), and never touching the verdict.
    // Any check that cannot prove its base failing set makes `fixed` null for
    // the whole run: a partial list would read as a complete one.
    let fixed = null;
    let fixedReason = 'no failing file classified baseline — base full run skipped';
    if (!computeFixed) {
      fixedReason = 'base full run disabled (--no-baseline-fixed)';
    } else if (baselineFailing.length > 0) {
      const union = new Set();
      fixedReason = null;
      for (const c of acceptedChecks) {
        const checkEnv = envOf(c.name);
        if (!c.command) { fixedReason = `${c.name} has no command to run at base`; break; }
        const r = await runAtBase({
          name: `${c.name}-base-full`, command: c.command, logDir, spawnImpl, now, cwd: baseDir, env: checkEnv, timeout: timeoutOf(c.name),
        });
        if (r.moved) { fixedReason = `${c.name} base full run: the scratch checkout was not at the base commit`; break; }
        if (typeof r.exitCode !== 'number') {
          fixedReason = `${c.name} base full run exited without a numeric code${r.timedOut ? ' (timed out)' : ''}`; break;
        }
        const text = readLog(r.logPath);
        if (text === null) { fixedReason = `${c.name} base full run log unreadable — see ${r.logPath}`; break; }
        const family = accountedFamily(text, at(baseDir));
        if (family === null) { fixedReason = `${c.name} base full run log does not account for its failures — see ${r.logPath}`; break; }
        if (parseCounts(text, family).tests === 0) { fixedReason = `${c.name} base full run ran no tests — see ${r.logPath}`; break; }
        const baseFailing = new Set(extractFailingFiles(text, family, at(baseDir)));
        // A load failure in a scratch worktree is indistinguishable from a
        // missing install unless HEAD resolves no dependencies either.
        if (headResolvesDeps || (checkEnv || {}).NODE_PATH) {
          for (const f of fileLevelFailures(text, family, at(baseDir))) baseFailing.delete(f);
        }
        const headFailing = new Set(failingByCheck[c.name] || []);
        for (const f of baseFailing) if (!headFailing.has(f) && git.inCheckout(headDir, f)) union.add(f);
      }
      if (fixedReason === null) fixed = [...union];
    }
    return {
      ...header,
      eligible: true,
      verdict: attributable.length === 0 ? 'pass' : 'fail',
      failingFiles: work.map((w) => w.file),
      failingByCheck,
      baselineFailing,
      flakyPassed,
      flakyLogs,
      baselineIsolated,
      attributable,
      attributedTests,
      new: attributable,
      fixed,
      ...(fixed === null ? { fixedReason } : {}),
      timedOut,
      concurrency: { declared: concurrency, used, reason },
      scratch: {
        path: scratch, reused: scratchReused, ...(scratchFallback !== undefined ? { fallback: scratchFallback } : {}), ...(scratchMoved ? { moved: true } : {}),
      },
    };
  } finally {
    for (const [sig, handler] of signalHandlers) process.removeListener(sig, handler);
    if (scratch) git.removeWorktree(scratch);
  }
}

module.exports = { adjudicate, realGit, findStaleBaselineWorktrees, slotScratchPath, backOffRan, RUNNER_ERROR_RE };
