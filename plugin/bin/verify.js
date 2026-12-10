#!/usr/bin/env node
// plugin/bin/verify.js — deterministic verification runner (#892).
// The caller resolves the project's check commands (verification.md Step 1)
// and passes each as --cmd <name>=<command>; this CLI owns execution order,
// per-check log capture, exit-code keying, bounded extraction, and
// report.json. Of .claude-tweaks/policy.yml it reads only the
// verify-suite-slots key's source (#6860), to tell an unset key from a set one
// (the heavy-run lane's "set a limit"); it never reads CLAUDE.md, and
// command resolution stays caller-side (spec: Option A boundary). Reading
// git and its own artifacts (the #1921 pass stamp) stays inside that boundary.
// A relative --scope path resolves against the checkout root (--cwd when
// given, else this process's own git toplevel), never against process.cwd()
// alone (#3017) — run this from any subdirectory and --scope still finds
// the real declaration. A declaration's `impact` block (#4024) narrows one
// suite to the test files a commit-stamped test-impact map says read a
// changed path: that suite runs impact.command with {files} naming a list
// file in the log dir, or its full command whenever the map cannot be
// trusted — report.json's scope.impact.fallback names why.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const { parseArgs, UsageError, USAGE, EXIT_NO_VERDICT } = require('./lib/verify/args');
const { runChecks, runOne, stopTrees } = require('./lib/verify/run');
const {
  resolveSuiteSlots, chooseLane, holdSlot, installSignalTeardown, workerCap, SlotUnavailableError,
} = require('./lib/verify/slot');
const { isQuickFileCount } = require('./lib/suite-slot');
const {
  adjudicate, realGit, findStaleBaselineWorktrees, backOffRan, RUNNER_ERROR_RE,
} = require('./lib/verify/baseline');
const {
  sniffFamily, extractFailingRegion, parseCounts, summaryLine, extractFailingFiles, stripAnsi, unattributedFailureCount,
} = require('./lib/verify/extract');
const { planRetry, runRetries, flakyCaveatLines } = require('./lib/verify/flaky');
const { matchPreExisting, trackedFiles, newAndFixed, unusedOnPass } = require('./lib/verify/pre-existing');
const { composeReport, writeReportAtomic, dirtyFilePaths, testRunsFor } = require('./lib/verify/report');
const { createGitReads } = require('./lib/verify/git-reads');
const {
  readStamp: readCountStamp, detectRegression, caveatLine,
  nextFlakyHits, flakyEscalations, escalationCaveatLine,
} = require('./lib/verify/count-stamp');
const { writeFileAtomic } = require('./lib/atomic-write');
const { composeStamp, writeStamp, readStamp: readVerifyStamp, anchorOf } = require('./lib/verify/stamp');
const {
  readDeclaration, generatedExemption, DECLARATION_PATH, resolveScopePath: sharedResolveScopePath, scopeSelfPath: sharedScopeSelfPath,
} = require('./lib/verify/declaration');
const { readSuiteStamps, writeSuiteStamps, composeSuiteCoverage } = require('./lib/verify/suite-stamp');
const {
  changedFiles, resolveBase, usableAnchor, scopedPassBase, mergeNarrowing, ChangedFilesError,
} = require('./lib/verify/changed-files');
const { selectScope, inertDirtyPaths } = require('./lib/verify/scope');
const { checkoutImpactContext } = require('./lib/verify/impact');
const { substituteFile, describePath } = require('./lib/verify/file-template');
const { fetchCiVerdict, createCiOnce, describeFallback, reuseCiVerdict, LOCAL_REQUESTED, NOT_CONSULTED, HEAD_NOT_PUSHED } = require('./lib/verify/ci-source');
const { resolveTarget, writeStagedItem } = require('./lib/stage-item/write');
const { appendEvent } = require('./lib/hooks/context');
const { formatEntry, appendEntry, resolveTarget: resolveDecisionTarget } = require('./lib/log-decision/append');
const { canonicalRealpath, lstatType, resolveWithin } = require('./lib/path-guard');
const { appendRunLine, runEntryFor, readLines: readCostLines } = require('./lib/test-cost/log');
const { removeActiveRuns } = require('./lib/test-cost/process-starts');
const { gatherInputs, planDeclared, classificationFields, commandLine, childEnv } = require('./lib/test-runs/path');
const {
  laneMode, laneHoldsCall, readLimitSet, ownCallName, takeLaneAfterSlot, rowWeight, writeGateRow,
  firstHoldNotice, collisionNotice, readDeclaredSlots,
} = require('./lib/test-runs/lane');
const { repositoryOf } = require('./lib/lane/paths');
const { splitWords } = require('./lib/test-runs/declared');
const { resolvePluginVersion } = require('./lib/plugin-version');
const { coreCount } = require('./lib/core-count');

// One invocation's answers to git's read-only questions (#5773). A read that must see a change this
// process may have made (the suites ran, a retry or adjudication) calls reads.invalidate() first.
const reads = createGitReads();

const KNOWN_SCOPES = new Set(['full', 'scoped', 'none', 'static-only', 'tool-scoped']);
// A --stamp-suite chunk runs a caller-chosen subset; kept out of KNOWN_SCOPES so --stamp-status is unchanged.
const STAMP_SUITE_MODE = 'stamp-suite';

function enrich(result) {
  if (result.skipped) return result;
  // #6607: a not-needed CI verdict deliberately ran nothing — no counts to
  // parse, so no countsFamily and no "counts unparsed" caveat.
  if (result.notNeeded) return { ...result, summary: 'not needed: CI skipped the job', failingRegion: null, counts: null };
  let text = '';
  try {
    text = fs.readFileSync(result.logPath, 'utf8');
  } catch {
    // Unreadable log degrades to absence, never to a fabricated pass —
    // summary/region/counts stay empty; exitCode still decides pass/fail.
    // #1837 review finding: this early return never set `countsFamily`, so
    // a `tests` check whose log went unreadable (a concurrent process
    // pruning the log dir is a recurring failure mode in this project)
    // silently skipped the countsUnparsed/CAVEAT mechanism entirely —
    // reproducing the exact "regression comparison silently disabled" bug
    // #1837 was filed to fix, via a different root cause than the
    // originally-diagnosed ANSI one. 'unreadable' is a real, honest family
    // value here — main() renders it as `CAVEAT: tests counts unparsed
    // (family unreadable) — ...`, distinct from a parse failure on readable
    // text.
    return {
      ...result,
      summary: result.spawnError || null,
      failingRegion: null,
      counts: null,
      ...(result.name === 'tests' ? { countsFamily: 'unreadable' } : {}),
    };
  }
  // #1837: strip ANSI once, before every parser — a coloured vitest/jest
  // summary line is otherwise invisible to the anchored regexes below. The
  // raw log file on disk stays raw; only this in-memory copy is stripped.
  const plain = stripAnsi(text);
  const family = sniffFamily(plain);
  const failed = result.exitCode !== 0;
  const counts = parseCounts(plain, family);
  // #3063: a hung check's own output rarely has a parseable summary line —
  // name the timeout explicitly rather than leaving the Summary column blank.
  const timeoutNote = result.timedOut ? `timed out after ${(result.durationMs / 1000).toFixed(1)}s` : null;
  return {
    ...result,
    summary: result.spawnError || timeoutNote || summaryLine(plain, family) || null,
    failingRegion: failed ? extractFailingRegion(plain, family) : null,
    counts,
    // A tests check whose counts didn't parse — surfaced on the report entry
    // only when a count-stamp comparison is actually in play (main() gates
    // this on countStampPath before it reaches composeReport).
    ...(result.name === 'tests' && counts === null ? { countsFamily: family } : {}),
  };
}

// #6627: the CPU column — core-seconds (user + system), one decimal. A dash where
// there is no figure: skipped, unmeasured, `unavailable`, or answered by CI (report.json
// keeps `cost: null` there, even when a local retry ran and logged its own cost).
function cpuCell(check) {
  const c = check.cost;
  if (check.skipped || check.ci || !c || c.unavailable) return '—';
  return ((c.cpuUserMs + c.cpuSystemMs) / 1000).toFixed(1);
}

// #6627: one cost-log line per check that ran here — every non-CI check, plus a
// CI-answered check whose local retry attempts ran (its line carries the attempts'
// sum). Never changes the verdict, exit code or output: any failure is swallowed.
function logCheckCosts(results, cwd, gateFields = null) {
  try {
    const loc = reads.locations(cwd);
    if (!loc.commonDir) return;
    const top = loc.toplevel ? canonicalRealpath(loc.toplevel) : null;
    if (!top) return;
    for (const check of results) {
      const entry = runEntryFor(check, gateFields && gateFields.get(check.name));
      if (entry) appendRunLine(loc.commonDir, entry, { worktree: top });
    }
  } catch { /* the cost log never changes a run */ }
}

// #6629: a local check whose command matches a declared testRuns command runs through the test
// path's planning — the same command line, worker bound and entry env, and its cost line carries the
// classifier's verdict — inside the slot the gate already holds (the path never takes a second one).
// A check without `via` runs its typed command verbatim, with the entry env and the classifier's
// scope. A `via` entry rebuilds the line (the via text, then the typed words re-quoted), which
// would break shell syntax, so a via check holding any (a newline or CR included) runs as typed
// and says so. Returns the checks to run and, by check name, the extra cost-line fields and the
// routed env; any failure leaves every check untouched.
const GATE_VIA_SAFE_COMMAND = /^[A-Za-z0-9_/.=:,+@%^ \t-]+$/;
function routeGateChecks(localCmds, { cwd, slots, lane }) {
  const fields = new Map();
  const envs = new Map();
  try {
    const loc = reads.locations(cwd);
    if (!loc.toplevel || !loc.commonDir) return { cmds: localCmds, fields, envs, files: [], root: null };
    const root = canonicalRealpath(loc.toplevel);
    const nowMs = Date.now();
    const git = (args) => execFileSync('git', args, {
      cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024,
    });
    const inputs = gatherInputs({ root, git, commonDir: loc.commonDir, nowMs, readLines: readCostLines });
    if (inputs.testRuns.status !== 'declared') return { cmds: localCmds, fields, envs, files: [], root };
    const cores = coreCount();
    const bound = workerCap(cores, slots);
    const build = resolvePluginVersion(process.env) ?? null;
    const realCwd = canonicalRealpath(cwd);
    const cmds = localCmds.map((c) => {
      const plan = planDeclared({
        words: splitWords(c.command), root, cwd: realCwd, ...inputs, nowMs,
      });
      if (!plan) return c;
      const viaLine = typeof plan.entry.via === 'string' && plan.entry.via !== '';
      if (viaLine && !GATE_VIA_SAFE_COMMAND.test(c.command)) {
        process.stderr.write(`verify.js: check "${c.name}" starts with a declared test command but holds shell syntax, so it ran as typed (testRuns via was not applied).\n`);
        return c;
      }
      // Caller and --cmd-env values win: the path's env fills only the names the check's own
      // environment lacks. The hold already set HELD and CT_TEST_WORKERS on process.env.
      const base = { ...process.env, ...(c.env || {}) };
      const full = childEnv(base, { entryName: 'verify', bound, workerEnv: inputs.testRuns.workerEnv });
      const added = {};
      for (const k of Object.keys(full)) if (full[k] !== base[k]) added[k] = full[k];
      fields.set(c.name, { ...classificationFields(plan, { lane, workers: bound }), build });
      const env = { ...(c.env || {}), ...added };
      envs.set(c.name, env);
      return { ...c, command: viaLine ? commandLine(plan.entry, plan.rest, bound) : c.command, env };
    });
    // The counter's declared test files, absolute on the canonical root (testFiles is null when git failed).
    return { cmds, fields, envs, files: (inputs.testFiles || []).map((f) => path.join(root, f)), root };
  } catch {
    return { cmds: localCmds, fields: new Map(), envs: new Map(), files: [], root: null };
  }
}

// #4024: the stdout line under `Scope:` for an impact declaration.
function impactLine(imp, ctx) {
  if (imp.files === null) return `Impact: full ${imp.suite} — ${imp.superseded ? 'superseded by a full-suite rule' : imp.fallback}`;
  if (!ctx.loaded) return `Impact: ${imp.selected} of the ${imp.suite} test file(s) selected — no impact-rule path changed, map not read`;
  const commit = ctx.mapCommit ? ctx.mapCommit.slice(0, 9) : 'none';
  const age = Number.isInteger(ctx.distance) ? ctx.distance : '?';
  // #4132: drift-selected tests are named only when there are some, so a run with the map at the base prints as before.
  const drift = imp.driftSelected > 0 ? `, ${imp.driftSelected} drift` : '';
  return `Impact: ${imp.selected} of ${ctx.headTests.length} test file(s) selected (map ${commit}, ${age} commit(s) old${drift})`;
}

function statusOf(check) {
  if (check.skipped) return `skipped: ${check.skipped}`;
  if (check.exitCode === 0 && check.flakyRetried && check.flakyRetried.length) return `pass (flaky-retried: ${check.flakyRetried.join(', ')})`;
  return check.exitCode === 0 ? 'pass' : 'fail';
}

// #3017: resolve a relative --scope path against the checkout root —
// --cwd when given, else this process's own git toplevel from its cwd —
// never the bare process.cwd() alone. A relative path resolved against
// the wrong cwd (the shell sitting in a subdirectory of the checkout)
// used to miss a real declaration file and silently fall back to an
// unscoped full run; it now resolves to the same absolute path a
// root-run invocation would reach. Shared by the check run and
// --stamp-status's own --scope (#3002/#2987).
function resolveScopePath(scope, scopeCwd) {
  if (path.isAbsolute(scope)) return scope;
  return sharedResolveScopePath(scope, reads.locations(scopeCwd).toplevel, scopeCwd);
}

// The git toplevel from scopeCwd — or, outside a git work tree, scopeCwd
// itself; every other git call the caller makes fails the same way.
function checkoutRoot(scopeCwd) {
  return reads.locations(scopeCwd).toplevel ?? scopeCwd;
}

// #2987: the repo-relative form of a resolved --scope path (the pure part is
// declaration.js's scopeSelfPath, shared with qa-stamp.js).
function scopeSelfPath(resolvedPath, scopeCwd) {
  return sharedScopeSelfPath(resolvedPath, reads.locations(scopeCwd).toplevel);
}

// The default `.claude-tweaks/verify-scope.json` at the checkout root (#4006),
// discovered only when it really lies inside this checkout (see stampStatus()
// for why). `path` is null when there is none to read; `error` names one that
// was ignored. An unreadable leaf is returned, so its read error surfaces.
function discoverDeclaration(cwd) {
  const candidate = resolveScopePath(DECLARATION_PATH, cwd);
  const leaf = lstatType(candidate).type;
  if (leaf === 'unreadable' || (leaf !== 'missing' && resolveWithin(candidate, checkoutRoot(cwd)) !== null)) {
    return { path: candidate, error: null };
  }
  if (leaf !== 'missing') {
    return { path: null, error: `${DECLARATION_PATH}: ignored — it does not resolve to a path inside this checkout (dangling, or a symlink to a target outside it)` };
  }
  return { path: null, error: null };
}

// #5119: a run without --scope still reads one block of the default
// declaration — `concurrency`, the machine-wide suite slot count. A
// declaration that cannot be read or fails validation counts as undeclared,
// named in one stderr line.
function defaultConcurrency(cwd) {
  const none = { suiteSlots: null, reruns: null, timeoutPatterns: [] };
  const { decl, error } = readDefaultDeclaration(cwd);
  if (error) {
    process.stderr.write(`verify.js: concurrency ignored — ${error}\n`);
    return none;
  }
  return decl ? decl.concurrency : none;
}

// The default declaration, read once per process and cwd (#5369): the unscoped
// localRuns refusal and defaultConcurrency both need it. `decl` is null when it
// is absent, unreadable or invalid; `error` carries the text defaultConcurrency prints.
const defaultDeclarations = new Map();
function readDefaultDeclaration(cwd) {
  if (defaultDeclarations.has(cwd)) return defaultDeclarations.get(cwd);
  let result;
  const found = discoverDeclaration(cwd);
  if (found.error) result = { decl: null, error: found.error };
  else if (found.path === null) result = { decl: null, error: null };
  else {
    const read = readDeclaration(found.path, undefined, { selfPath: scopeSelfPath(found.path, cwd) });
    result = read.ok ? { decl: read.decl || null, error: null } : { decl: null, error: read.errors[0] };
  }
  defaultDeclarations.set(cwd, result);
  return result;
}

// report.json's `slot` (and baselineAdjudicated.slot) for a held suite slot.
function slotReport(hold) {
  return {
    lane: hold.lane, index: hold.index, waitedMs: hold.waitedMs, slots: hold.slots, source: hold.source,
  };
}

// The verify event's `ci` (#5369): one entry per CI-declared suite this run considered.
function ciEventEntries(ciAttempts) {
  return ciAttempts.map((a) => ({
    suite: a.suite, used: a.used, fallback: a.fallback, dirtyExempt: a.dirtyExempt ?? null, ...(a.notNeeded ? { notNeeded: true } : {}),
  }));
}

// The verify event's `impact` subset — absent unless the selection consulted an impact map.
function impactEventFields(sel) {
  return sel && sel.impact ? { impact: {
    suite: sel.impact.suite, fallback: sel.impact.fallback, superseded: sel.impact.superseded,
    selected: sel.impact.selected, supersedingPaths: sel.impact.supersedingPaths,
  } } : {};
}

// The stderr text of a run that ended with no verdict (exit 3): CI could not
// answer a check and --local was not passed — either the declaration keeps the
// check off this machine (localRuns "on-request", #5369), or HEAD is not on the
// remote, which stops the run under any declaration (#5800).
function noVerdictLines(attempt, sha) {
  if (attempt.fallback === HEAD_NOT_PUSHED) {
    return [
      `verify.js: no verdict yet for check "${attempt.suite}" — CI could not answer (head-not-pushed): HEAD ${String(sha).slice(0, 9)} is not on the remote; no check ran and no pass stamp was written.`,
      '  Push the branch (commit first if the tree is dirty), then re-run this command,',
      '  or re-run it with --local to run the check on this machine.',
    ];
  }
  return [
    `verify.js: no verdict yet for check "${attempt.suite}" — CI could not answer (${describeFallback(attempt)}), and the declaration's localRuns "on-request" keeps it off this machine; no check ran and no pass stamp was written.`,
    '  Either push the branch (commit first if the tree is dirty) so HEAD is the head of an open PR, then re-run this command,',
    '  or re-run it with --local to run the check on this machine.',
  ];
}

// Verify event (#1928): resolves --run through the anchored-target guard and appends `fields`.
// A refused target is reported aloud (never silently, never fatal) and returns null.
function writeVerifyEvent(runArg, fields) {
  const target = resolveTarget({ runDir: runArg });
  if (!target.ok) {
    process.stderr.write(`verify.js: --run ${runArg} refused (${target.reason}) — not an anchored run directory under the main checkout ([IL-127]); no verify event written\n`);
    return null;
  }
  appendEvent(target.dir, 'verify', fields);
  return target;
}

// --stamp-status (#1921): a read of the runner's own artifact. Status is data,
// never a failure — exit 0 in every case, including "no checkout at all".
// `dirty` and `head` are recomputed fresh from the live tree, never echoed
// from the stored stamp (spec Gotchas: a tree that went dirty after a clean
// pass reports match:false).
function stampStatus(parsed) {
  const ownGitDir = reads.locations(process.cwd()).gitDir;
  const gitDir = parsed.gitDir || ownGitDir;
  const stamp = gitDir ? readVerifyStamp(gitDir) : null;
  const git = gitDir ? reads.treeState(process.cwd()) : { sha: null, dirty: null };
  const present = stamp !== null;
  const scope = present ? (stamp.scope || null) : null;
  // An explicit --git-dir that is not this checkout's own git dir can never
  // match: head/dirty above are always the invoking cwd's (the tree-state read
  // takes the invoking cwd), so a foreign --git-dir's stamp is still read and
  // reported, but never trusted as verifying THIS cwd's HEAD — otherwise a
  // sibling checkout sitting at the same commit could read match:true for a
  // verification it never ran (review finding, refs #1921).
  const requestedGitDir = parsed.gitDir ? canonicalRealpath(parsed.gitDir) : null;
  const resolvedOwnGitDir = ownGitDir ? canonicalRealpath(ownGitDir) : null;
  const foreignGitDir = Boolean(parsed.gitDir)
    && (requestedGitDir === null || resolvedOwnGitDir === null || requestedGitDir !== resolvedOwnGitDir);
  // Declaration read once (#3002/#2987): feeds both the generated-path
  // live-dirty exemption directly below and the per-suite composition
  // further down — read here rather than twice. An explicit --scope always
  // wins; with none given, the default `.claude-tweaks/verify-scope.json` at
  // the checkout root is discovered when it exists (#4006), so a bare
  // --stamp-status — what every re-verify gate runs — sees the same composed
  // and generated-exempt verdicts a --scope call would. No discovery under a
  // foreign --git-dir (that checkout's declaration is never read as this one's).
  // A discovered declaration is trusted only when it really lies inside this
  // checkout: one that resolves outside it (a symlink to an untracked or
  // out-of-tree file) can change without dirtying the tree, widening
  // `generated` or shrinking the declared suites under a verdict that still
  // reads verified — so it, and a dangling one, is reported, never read. An
  // unreadable leaf is read anyway, so its error reaches scopeError.
  let scopePath = null;
  let discovered = false;
  let discoveryError = null;
  if (!foreignGitDir) {
    if (parsed.scope) {
      scopePath = resolveScopePath(parsed.scope, process.cwd());
    } else {
      const found = discoverDeclaration(process.cwd());
      scopePath = found.path;
      discovered = found.path !== null;
      discoveryError = found.error;
    }
  }
  const scopeRead = scopePath !== null
    ? readDeclaration(scopePath, undefined, { selfPath: scopeSelfPath(scopePath, process.cwd()) })
    : null;
  const scopeDecl = scopeRead && scopeRead.ok ? scopeRead.decl : null;
  // Status is data, never a failure (exit 0 stays), but a --scope that could
  // not be read — or was ignored because --git-dir names another checkout —
  // is reported rather than looking exactly like "no --scope given"; the
  // check run treats an unreadable one as a usage error (#3017). A missing
  // default file is silent (no declaration is a legitimate project shape); an
  // unreadable discovered one reports its errors and the verdict falls back
  // to the single stamp.
  let scopeError = null;
  if (parsed.scope && foreignGitDir) scopeError = '--scope: ignored — --git-dir names another checkout, whose declaration and per-suite records are never read as this one\'s';
  else if (discoveryError) scopeError = discoveryError;
  else if (scopeRead && !scopeRead.ok) scopeError = scopeRead.errors.join('; ');
  else if (scopeRead && scopeRead.missing && !discovered) scopeError = `--scope: no declaration at ${scopePath}`;
  // #2987: the SAME generated-path exemption bin/verify.js's own stamp-write
  // gate applies, re-derived here against the LIVE tree rather than trusted
  // from the stored stamp — a tree a declared check regenerates every run
  // (a build rewriting `next-env.d.ts`) stays "dirty" forever in the working
  // copy, so without this, `match`/`verifiedHead` below would never read
  // true again after the one run that earned the exemption at write time.
  // Only computed when a declaration was named (--scope) or discovered
  // (#4006) and carries a `generated` list; `effectiveDirty` falls back to
  // the live boolean otherwise — no behavior change for a project that
  // doesn't declare one.
  const liveGeneratedExempt = scopeDecl && scopeDecl.generated.length && gitDir && git.dirty === true
    ? generatedExemption(dirtyFilePaths(), scopeDecl.generated)
    : null;
  const effectiveDirty = liveGeneratedExempt !== null ? false : git.dirty;
  // A stamp recorded against a dirty tree (stored dirty !== false) can never
  // cover a verified-clean HEAD, regardless of the live tree's current state:
  // the write gate never consults dirty, so a stamp written mid-edit is
  // otherwise indistinguishable from one written on a pristine HEAD once the
  // edit is discarded (review finding, refs #1921).
  const storedClean = present && stamp.dirty === false;
  const stampCoversCleanHead = !foreignGitDir && storedClean && git.sha !== null && stamp.sha === git.sha && effectiveDirty === false;
  // A baseline-adjudicated pass (#3043) carries a `baseline` marker: HEAD was
  // accepted with environment-baseline failures still red, so it is verified
  // (verifiedHead) but never a clean full pass — `match` keeps its strict
  // meaning, and the marker is surfaced as `baselineAdjudicated`.
  const baselineAdjudicated = present && stamp.baseline !== null && typeof stamp.baseline === 'object';
  // #3129: a preExisting-adjudicated pass (declared pre-existing/unrelated
  // test failures) is, like a baseline-adjudicated one, verified but never a
  // clean full pass — excluded from `match` the same way.
  const preExistingAdjudicated = present && stamp.preExisting !== null && typeof stamp.preExisting === 'object';
  const match = stampCoversCleanHead && scope === 'full' && !baselineAdjudicated && !preExistingAdjudicated;
  // verifiedHead (#1923): "HEAD is verified" for the re-verify sites — a
  // clean HEAD covered either by a full pass (match) or by a passing
  // scoped/none/static-only/tool-scoped run whose fullSha anchor is still an
  // ancestor of HEAD (the scoped run verified exactly the delta since that
  // anchor). Never true for a foreign --git-dir, a dirty tree, or a stamp
  // whose anchor a history rewrite stranded. `match` keeps its strict
  // full-pass meaning; Skip-if-recent and /review Step 1.5 read this field.
  // a stamp with no scope (corrupt/hand-edited) is unknown coverage, never verified
  const verifiedHeadBySingleStamp = stampCoversCleanHead
    && (scope === 'full' || (KNOWN_SCOPES.has(scope) && usableAnchor({ stamp }) !== null));
  // #3002: a second, independent path to verifiedHead — every check declared
  // in a project's verify-scope.json has its own passing per-suite record at
  // this exact clean HEAD, composed from one or more chunked `--stamp-suite`
  // runs rather than one single full-set pass. Only computed when the caller
  // named (--scope) or the checkout carries a default declaration (#4006);
  // null otherwise, same as every other declaration-gated field in this
  // codebase. Never consulted for a
  // foreign --git-dir, same rule the single stamp's own match/verifiedHead
  // already apply above.
  let suiteComposed = null;
  if (scopeDecl) {
    const declaredChecks = [
      ...(scopeDecl.checks.types !== null ? ['types'] : []),
      ...(scopeDecl.checks.lint !== null ? ['lint'] : []),
      ...scopeDecl.suites,
    ];
    const suiteStamps = gitDir ? readSuiteStamps(gitDir) : {};
    suiteComposed = composeSuiteCoverage({
      declaredChecks, suiteStamps, headSha: git.sha, headDirty: effectiveDirty,
    });
  }
  const verifiedHead = verifiedHeadBySingleStamp || Boolean(suiteComposed && suiteComposed.complete);
  const status = {
    present,
    sha: present ? stamp.sha : null,
    head: git.sha,
    dirty: git.dirty,
    scope,
    fullSha: present ? anchorOf(stamp) : null,
    match,
    verifiedHead,
    baselineAdjudicated,
    preExistingAdjudicated,
    reportPath: present && typeof stamp.reportPath === 'string' ? stamp.reportPath : null,
    suiteComposed,
    // #2987: the stamp's own recorded exemption (what was dirty-but-exempt
    // when it was written), and this call's own live re-check (null when no
    // --scope with a `generated` list was given, or the live tree isn't
    // dirty at all) — two different moments, surfaced separately rather than
    // merged, since a live recheck can legitimately diverge from what the
    // stamp recorded (a different generated file dirty now than at write time).
    generatedExempt: present && Array.isArray(stamp.generatedExempt) ? stamp.generatedExempt : null,
    liveGeneratedExempt,
    scopeError,
  };
  // #4347: a CI-sourced pass verifies HEAD exactly as a local one does; the
  // source is named only when the stamp carries one, so a local stamp's
  // status is unchanged.
  if (present && stamp.source === 'ci') {
    status.source = 'ci';
    status.ci = stamp.ci;
  }
  process.stdout.write(`${JSON.stringify(status)}\n`);
  process.exitCode = 0;
}

// --changed-files (#1923): the read-only "what changed in this run" set the
// skills consume — /claude-tweaks:test affected and qa affected read
// this instead of hand-rolling `git diff --name-only` (empty for every
// committed pipeline diff). Same base resolution as --scope: the checkout's
// own stamp anchor when usable, else --base / --integration-branch; an
// unresolvable base is exit 1 with a message, never an empty list.
// --ignore-stamp (#3048) skips that stamp anchor, so a stamp written right
// after the build's own commits cannot hide them.
function changedFilesMode(parsed) {
  // Nothing in this mode spawns or writes the tree, so one HEAD read is valid throughout.
  const { gitDir: ownGitDir, head } = reads.locations(process.cwd());
  const priorStamp = ownGitDir ? readVerifyStamp(ownGitDir) : null;
  const anchorStamp = parsed.ignoreStamp ? null : priorStamp;
  let base;
  try {
    base = resolveBase({
      stamp: anchorStamp, integrationBranch: parsed.integrationBranch, base: parsed.base, requireNonDegenerate: true, head,
    });
  } catch (err) {
    if (!(err instanceof ChangedFilesError)) throw err;
    process.stderr.write(`--changed-files: ${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  const { files } = changedFiles({ base });
  const result = { base, files };
  // #2486: a distinct signal for the degenerate case a caller would
  // otherwise only catch by independently cross-checking via `git diff` —
  // covers any remaining legitimate base===HEAD outcome (e.g. no
  // --integration-branch to fall through to, or the branch really is fully
  // merged into it) that the requireNonDegenerate skip above cannot resolve.
  if (head && base === head) {
    result.warning = 'resolved base equals HEAD — diff will be empty';
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = 0;
}

async function main() {
  process.stdout.on('error', (err) => { if (err.code !== 'EPIPE') throw err; });
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`${err.message}\n${USAGE}\n`);
      process.exitCode = 2;
      return;
    }
    throw err;
  }

  if (parsed.stampStatus) { stampStatus(parsed); return; }
  if (parsed.changedFiles) { changedFilesMode(parsed); return; }

  // Default paths resolve against the checkout's own git dir (#1921) so the
  // canonical skill invocation is one plain command with no $(...)
  // substitutions (the worktree Bash-shape guard refuses two of them).
  // Explicit flags win; outside a checkout the tmpdir fallback stands and
  // no count stamp is persisted. Computed once (nit, re-review): the --scope
  // anchor read below (M5) needs this exact own-git-dir value too, never a
  // --git-dir override, so it is resolved here rather than a second time.
  const ownGitDir = reads.locations(process.cwd()).gitDir;
  // #3799: --cwd moves only the check spawns, so a --cwd in another checkout would
  // credit this checkout's stamp and report with checks that ran elsewhere — refused before anything runs.
  if (parsed.cwd && ownGitDir) {
    const cwdGitDir = reads.locations(path.resolve(parsed.cwd)).gitDir;
    // OS-cased on both sides (#3417's canonicalRealpath), so a case-variant --cwd
    // into this same checkout matches. An unresolvable side is foreign, never a
    // match — stampStatus()'s --git-dir rule.
    const realOwnGitDir = canonicalRealpath(ownGitDir);
    const realCwdGitDir = cwdGitDir === null ? null : canonicalRealpath(cwdGitDir);
    if (realCwdGitDir === null || realOwnGitDir === null || realCwdGitDir !== realOwnGitDir) {
      process.stderr.write(`--cwd ${parsed.cwd} resolves to git dir ${realCwdGitDir ?? cwdGitDir ?? 'none (not inside a git checkout)'}, not this checkout's (${realOwnGitDir ?? ownGitDir}) — run verify.js from inside the target checkout so its stamp and report land there (#3799)\n${USAGE}\n`);
      process.exitCode = 2;
      return;
    }
  }
  // #5369: under localRuns "on-request" an unscoped run naming a CI-declared suite is a run on
  // this machine, so it needs --local (or --scope, which takes the suite from CI). An unreadable
  // or invalid default declaration has decl null and is never refused.
  if (!parsed.scope && parsed.local !== true) {
    const { decl: defaultDecl } = readDefaultDeclaration(parsed.cwd || process.cwd());
    if (defaultDecl && defaultDecl.localRuns === 'on-request') {
      const ciCmd = parsed.cmds.find((c) => Object.hasOwn(defaultDecl.ci, c.name));
      if (ciCmd) {
        process.stderr.write(`verify.js: ${DECLARATION_PATH} sets localRuns "on-request", so the CI-declared check "${ciCmd.name}" runs on this machine only when asked: pass --scope ${DECLARATION_PATH} to take it from CI, or --local to run it here.\n${USAGE}\n`);
        process.exitCode = 2;
        return;
      }
    }
  }
  const gitDir = parsed.gitDir || ownGitDir;
  const logDir = parsed.logDir
    || (gitDir ? path.join(gitDir, 'claude-tweaks-verify') : fs.mkdtempSync(path.join(os.tmpdir(), 'claude-tweaks-verify-')));
  fs.mkdirSync(logDir, { recursive: true });
  // #3043: an unresolvable --baseline is a usage error before any check runs.
  let bgit = null;
  let baseSha = null;
  const staleWarnings = [];
  function flushStaleWarnings() {
    // fs.writeSync, not process.stderr: this may run inside the 'exit' event.
    for (const line of staleWarnings.splice(0)) fs.writeSync(2, line);
  }
  if (parsed.baseline) {
    bgit = realGit(parsed.cwd || process.cwd(), { locations: (d) => reads.locations(d) });
    baseSha = bgit.resolveCommit(parsed.baseline);
    if (baseSha === null) {
      process.stderr.write(`--baseline: ${parsed.baseline} does not resolve to a commit\n${USAGE}\n`);
      process.exitCode = 2;
      return;
    }
    // Named, never swept — see findStaleBaselineWorktrees (#3064).
    // #5369/#5800: held until the no-verdict decision so an exit-3 run's stderr line 1
    // is the no-verdict line; a run that ends earlier flushes them at exit.
    for (const dir of findStaleBaselineWorktrees(bgit.listWorktrees)) {
      staleWarnings.push(`verify.js: a stale baseline scratch worktree is registered at ${dir} from an earlier interrupted run — remove it manually: git worktree remove --force ${dir}\n`);
    }
    // Held only when a --scope declaration may turn out to carry a ci block
    // (a run that can end with no verdict, #5800); any other run prints them now, or right after the
    // declaration is read, exactly as before.
    if (!parsed.scope) flushStaleWarnings();
    else if (staleWarnings.length) process.once('exit', flushStaleWarnings);
  }
  const jsonPath = parsed.json || path.join(logDir, 'report.json');
  const countStampPath = parsed.countStamp || (gitDir ? path.join(gitDir, 'claude-tweaks-test-count.json') : null);
  // #3757: the commit this run verifies is the HEAD it starts on — taken before
  // the --scope selection and runChecks, so selection, checks and stamp agree.
  const startGit = reads.treeState(process.cwd());
  const startSha = startGit.sha;

  // --scope (#1922): declaration → changed files since the anchor → pure
  // selection → filtered check set. Without --scope every value below is
  // its full-run default and the run is byte-for-byte today's.
  let sel = null;
  let resolvedBase = null;
  let files = [];
  let cmds = parsed.cmds;
  let decl = null;
  let priorStamp = null;
  let narrowing = null;
  // #5773: the raw working-tree status changedFiles read in this invocation, kept only when nothing can write the tree before its next reader.
  let scopeStatusRead = null;
  // #4024: the impact map context and, when a subset runs, its list.
  let impactCtx = null;
  let impactSubset = null;
  // #5119: tool-scoped mode's {base}-substituted tests command — like an
  // impact subset, a command that is not a full suite (the slot lane rule).
  let toolScopedCommand = null;
  // #2779: a check's --cmd-env variables, by check name — for the two spawns
  // that are not a parsed --cmd entry itself (tool-scoped's synthesized
  // `tests`, and a flaky retry of a check), so they run in the same
  // environment as the check they stand in for.
  // #3511: resolves through the effective check set (`cmds`, which --scope
  // rebuilds with declared-only suites carrying their --cmd-env), falling
  // back to the parsed --cmd entries.
  const routedEnvs = new Map();
  // The process-start counter's inputs (#6628): the declared test files and the root, set where the
  // gate's checks are routed; the retry runs before that point, and a nested gate leaves them empty.
  let countedFiles = [];
  let countedRoot = null;
  const envOf = (name) => {
    if (routedEnvs.has(name)) return routedEnvs.get(name);
    const declared = cmds.find((c) => c.name === name) || parsed.cmds.find((c) => c.name === name);
    return declared && declared.env ? declared.env : null;
  };
  // #3063: a check's own --cmd-timeout, reused as the bounded default for
  // its per-file --baseline base/isolated runs (baseline.js's `run()`).
  const timeoutOf = (name) => {
    const declared = parsed.cmds.find((c) => c.name === name);
    return declared && typeof declared.timeout === 'number' ? declared.timeout : null;
  };
  // #5685: the bound for a check's per-file base, isolated and retry runs — its
  // --baseline-timeout when given, else timeoutOf (the #3063 behavior). The
  // base full run keeps timeoutOf: it is the whole suite, not one file.
  const fileTimeoutOf = (name) => {
    const bound = (parsed.baselineTimeouts || []).find((t) => t.name === name);
    return bound ? bound.ms : timeoutOf(name);
  };
  // The per-file --baseline template map (#3043). Under --scope (#3511) the
  // block below completes it from the declaration's retry templates.
  const baselineCmdMap = new Map(parsed.baselineCmds.map((b) => [b.name, b.template]));
  if (parsed.scope) {
    // Every --scope usage error below shares this exit shape (message, then
    // USAGE, then exit code 2); pulled into one helper so the five sites
    // differ only in their message.
    function scopeUsageExit(message) {
      flushStaleWarnings();
      process.stderr.write(`${message}\n${USAGE}\n`);
      process.exitCode = 2;
    }

    const resolvedScopePath = resolveScopePath(parsed.scope, parsed.cwd || process.cwd());

    const read = readDeclaration(resolvedScopePath, undefined, {
      selfPath: scopeSelfPath(resolvedScopePath, parsed.cwd || process.cwd()),
    });
    if (!read.ok) {
      scopeUsageExit(read.errors.join('\n'));
      return;
    }
    if (read.missing) {
      // #3017: a --scope path that still does not exist after resolving
      // against the checkout root is a usage error, not "no declaration" —
      // the prior silent full-run fallback is exactly how a cwd/typo
      // mismatch went unnoticed until an unscoped run had already run.
      scopeUsageExit(`--scope: no declaration at ${resolvedScopePath} (resolved from ${parsed.scope})`);
      return;
    }
    decl = read.decl;
    if (!(decl && decl.ci)) flushStaleWarnings();

    // AC5 (review L13): the --cmd-name-vs-declaration check only needs decl,
    // so it runs immediately after the declaration is read — before any
    // anchor/base resolution below, so a bad --cmd name never pays for a git
    // call it doesn't need. H2's required-names check (below) cannot move
    // here: it needs `sel`, which needs the anchor resolved first.
    if (decl) {
      const allowed = new Set(['types', 'lint', ...decl.suites]);
      const bad = parsed.cmds.find((c) => !allowed.has(c.name));
      if (bad) {
        scopeUsageExit(`--scope: --cmd "${bad.name}" is not types, lint, or a declared suite (${decl.suites.join(', ')})`);
        return;
      }
    }

    // #3511: under --scope, --baseline's templates resolve from the
    // declaration. args.js cannot read it, so it no longer rejects a
    // --baseline-cmd naming no --cmd, nor --baseline without any --baseline-cmd,
    // when --scope is set; both checks live here. An explicit --baseline-cmd
    // wins; each declared suite without one falls back to its retry template.
    if (decl && parsed.baseline) {
      const known = new Set([...parsed.cmds.map((c) => c.name), ...decl.suites]);
      const stray = parsed.baselineCmds.find((b) => !known.has(b.name));
      if (stray) {
        const cmdNames = parsed.cmds.map((c) => c.name).join(', ');
        scopeUsageExit(`--scope: --baseline-cmd "${stray.name}" names no --cmd or declared suite (--cmd: ${cmdNames || 'none'}; suites: ${decl.suites.join(', ') || 'none'})`);
        return;
      }
      const strayTimeout = (parsed.baselineTimeouts || []).find((t) => !known.has(t.name));
      if (strayTimeout) {
        const cmdNames = parsed.cmds.map((c) => c.name).join(', ');
        scopeUsageExit(`--scope: --baseline-timeout "${strayTimeout.name}" names no --cmd or declared suite (--cmd: ${cmdNames || 'none'}; suites: ${decl.suites.join(', ') || 'none'})`);
        return;
      }
      for (const name of decl.suites) {
        if (!baselineCmdMap.has(name) && decl.retry[name]) baselineCmdMap.set(name, decl.retry[name]);
      }
      if (baselineCmdMap.size === 0) {
        scopeUsageExit(`--scope: --baseline: no --baseline-cmd and the declaration has no retry template (declared suites: ${decl.suites.join(', ') || 'none'}) — pass --baseline-cmd <suite>=<template-with-{file}> or declare retry`);
        return;
      }
    }

    // #3002: --stamp-suite reads the declaration for the same name-vs-
    // declaration check just above and for the declared-check-list
    // composition at --stamp-status time, but deliberately skips everything
    // below — the anchor/base resolution, selectScope's file-based
    // selection, and H2's "every selected check must be present" validation
    // all assume this ONE invocation covers whatever the selection decided
    // needs to run. A chunked run is the opposite: each invocation covers an
    // arbitrary, caller-chosen subset of the declared checks, with no
    // changed-file selection involved at all — selectScope would otherwise
    // force mode 'full' (no prior single-stamp anchor ever exists for a
    // chunked project) and then H2 would demand every declared check appear
    // in THIS invocation's --cmd list, defeating the whole point of
    // chunking. `cmds` stays `parsed.cmds` unchanged; `sel`/`resolvedBase`/
    // `files` stay at their no-scope defaults.
    // #5369: under localRuns "on-request" a chunk naming a CI-declared suite is a run on this
    // machine, so it needs --local; it never consults CI. Before any gh call, check or slot hold.
    if (parsed.stampSuite && decl && decl.localRuns === 'on-request' && parsed.local !== true) {
      const ciCmd = parsed.cmds.find((c) => Object.hasOwn(decl.ci, c.name));
      if (ciCmd) {
        scopeUsageExit(`verify.js: ${parsed.scope} sets localRuns "on-request", so the --stamp-suite chunk of the CI-declared check "${ciCmd.name}" is a run on this machine: pass --local to run it here.`);
        return;
      }
    }

    if (!parsed.stampSuite) {
      // M5 (review): the anchor always reads THIS checkout's OWN git dir,
      // never an explicit --git-dir — the identical rule stampStatus() applies
      // above (a foreign --git-dir's stamp is read but never trusted): a
      // sibling checkout must never borrow another repo's pass as its own.
      // (ownGitDir is resolved once, above, alongside the default log-dir.)
      priorStamp = ownGitDir ? readVerifyStamp(ownGitDir) : null;

      // The usable anchor is derived once and handed to resolveBase, so the
      // merge-base --is-ancestor / rev-parse --verify pair is not asked twice.
      const anchorSha = usableAnchor({ stamp: priorStamp });
      try {
        resolvedBase = resolveBase({
          stamp: priorStamp, integrationBranch: parsed.integrationBranch, base: parsed.base, anchor: anchorSha,
        });
      } catch (err) {
        if (!(err instanceof ChangedFilesError)) throw err;
        scopeUsageExit(`--scope: ${err.message}`);
        return;
      }

      // H4 (review): an explicit --base that resolves to a commit other than
      // the stamp's own anchor is a contradiction, not a silent override — the
      // caller almost certainly meant the anchor, and running the diff against
      // the wrong base would silently under- or over-verify. usableAnchor is
      // the exact same "is this anchor still usable" test resolveBase's own
      // anchor-first path applies above — a bare rev-parse with no ancestor
      // check (the earlier version of this block) could reject a --base that
      // is legitimately correct once history was rewritten and the old anchor
      // stopped being an ancestor of HEAD, even though it still resolves to a
      // real (now-stranded) commit (#1922 re-review NEW-1).
      // Computed once, reused by the H4 --base check right below and by the
      // scope selection further down: a stamp whose anchor is not a usable
      // ancestor of HEAD (a rewritten/rebased history) must never reach
      // selectScope as if it were still valid — that would stamp a non-full
      // run with `base` pointing at today's merge-base but `fullSha` still
      // naming the stale anchor, breaking the base === fullSha invariant a
      // full run relies on. Passing `stamp: null` instead forces mode 'full'
      // (#1922 review finding: stale anchor must force a full run) unless the
      // declaration has an impact or a ci block and --integration-branch
      // supplies a merge-base, which re-anchors the run on it.
      if (parsed.base) {
        if (anchorSha && resolvedBase !== anchorSha) {
          scopeUsageExit(`--scope: --base ${parsed.base} conflicts with the stamp anchor ${anchorSha.slice(0, 9)}; omit --base or clear the stamp (after an integration-branch merge, --integration-branch narrows the scoped set to this branch's own delta)`);
          return;
        }
      }

      // #5075: a delta since a clean passing non-full stamp (the scoped pass the run
      // before this one wrote) that holds only bookkeeping paths (every one selecting no
      // suite) needs no suite: it is classified from that pass's sha with no impact
      // context, so an impact-rule path reads map-missing, selects its suite and never
      // reads none. A `none` there takes the pass's sha as `base`; sel.base stays the
      // anchor, so fullSha does not move. Any other delta falls through to the code below.
      // The bookkeeping-only classification is measured from S while fullSha stays F, so an
      // explicit --base equal to the anchor is replaced by S when this fires and the report's
      // "since S" is intended. An empty delta (HEAD === S) is excluded: the prior pass already verified it, so callers read `--stamp-status` and skip, leaving #1923's repeat-run behaviour as it was.
      let pass = null;
      const passBase = scopedPassBase({ stamp: priorStamp, anchor: anchorSha });
      if (passBase) {
        const short = changedFiles({ base: passBase });
        const passSel = selectScope({ decl, files: short.files, stamp: priorStamp });
        if (passSel.mode === 'none' && short.files.length > 0) pass = { base: passBase, files: short.files, sel: passSel };
      }
      if (pass) {
        resolvedBase = pass.base;
        files = pass.files;
        sel = pass.sel;
        cmds = [];
        if (decl.impact) impactCtx = { loaded: false };
      } else {
        // #4024: an impact declaration also needs each changed path's A/M/D status.
        const statusCapture = {};
        const changed = changedFiles({ base: resolvedBase, withStatus: Boolean(decl.impact), capture: statusCapture });
        // Only without an impact declaration may the generated-path read below reuse it: impact.fetch (a shell command)
        // and the impact-files.txt write run between the two reads otherwise and can change the tree (#5773).
        if (!decl.impact) scopeStatusRead = statusCapture.status;
        files = changed.files;
        let statuses = changed.statuses || null;
        const unnarrowed = { files, statuses };
        // #3072: anchored on a full pass and asked about an integration branch the
        // run has since merged — narrow to the branch's own delta. Only when the
        // resolved base IS the usable anchor; with no anchor, resolveBase already
        // returned the merge-base, which excludes merged-in files by construction.
        if (parsed.integrationBranch && anchorSha && resolvedBase === anchorSha) {
          // Handed the working-tree read made just above: only git reads ran between the two (#5773).
          narrowing = mergeNarrowing({ anchor: anchorSha, integrationBranch: parsed.integrationBranch, files, status: statusCapture.status });
          if (narrowing) {
            files = narrowing.files;
            if (statuses) statuses = Object.fromEntries(files.map((f) => [f, statuses[f]]));
          }
        }
        // Test-impact selection (#4024): load the map (one impact.fetch when it
        // has a problem) — lazily, only if selection reads it — select, and for a
        // non-empty subset run impact.command with {files} = a list file in the
        // log dir. A list that cannot be handed over re-selects with that reason,
        // so the suite runs its full command. With no usable stamp anchor, the
        // --integration-branch merge-base anchors a declaration with an impact or
        // a ci block (selectScope decides); an explicit --base never does (it
        // runs full, as before).
        // anchorSha was proved an ancestor of HEAD above; only git reads (changedFiles, mergeNarrowing) run before the
        // lazy first map read, so a map pinned to that same commit need not ask again (#5773).
        if (decl.impact) impactCtx = checkoutImpactContext({
          decl,
          knownAncestor: anchorSha,
          cwd: parsed.cwd || process.cwd(),
          locate: ({ cwd }) => {
            const l = reads.locations(cwd);
            return l.toplevel && l.commonDir ? { repoRoot: l.toplevel, commonDir: l.commonDir } : null;
          },
        });
        const fallbackBase = !anchorSha && parsed.integrationBranch && !parsed.base ? resolvedBase : null;
        const select = (impact) => selectScope({ decl, files, stamp: anchorSha ? priorStamp : null, statuses, impact, fallbackBase });
        sel = select(impactCtx);
        // #4638: narrowing never earns a zero-suite stamp. Re-select over the full set;
        // a delta whose paths map to no suite still reads none (or static-only) there and still stamps.
        if (narrowing && sel.suites.length === 0) {
          ({ files, statuses } = unnarrowed);
          narrowing = null;
          sel = select(impactCtx);
        }
        if (sel.impact && sel.impact.files && sel.impact.files.length) {
          const listPath = path.resolve(logDir, 'impact-files.txt');
          const sub = substituteFile(decl.impact.command, listPath, { token: '{files}' });
          const lineBreak = sel.impact.files.find((f) => /[\r\n]/.test(f));
          let listProblem = null;
          if (!sub.ok) listProblem = `files-list-unquotable: ${sub.reason}`;
          else if (lineBreak !== undefined) listProblem = `files-list-unwritable: line break in ${describePath(lineBreak)}`;
          if (listProblem) sel = select({ ...impactCtx, problem: listProblem });
          else impactSubset = { suite: decl.impact.suite, command: sub.command, listPath, files: sel.impact.files };
        }
        // In subset mode the impact suite runs impact.command, whatever the
        // --cmd or declared command for it says (those are its full command).
        const subsetCommandFor = (name) => (impactSubset && name === impactSubset.suite ? impactSubset.command : null);
        // #3022: a map-form checks.tests (and checks.types/checks.lint, same
        // rule) declares its own per-suite command — a selected name now runs
        // that command unless a --cmd of the same name overrides it (command-
        // line always wins, so a one-off override never needs touching the
        // file). The single-string tests form is untouched: declaredCommandFor
        // only ever reads a map, so a non-map-form 'tests' suite still requires
        // an explicit --cmd exactly as before (the tool-scoped {base} form below
        // already covers that case its own way).
        const declaredTestsMap = decl && decl.checks.tests && typeof decl.checks.tests === 'object' ? decl.checks.tests : null;
        const declaredCommandFor = (name) => {
          if (!decl) return null;
          if (name === 'types' || name === 'lint') return decl.checks[name];
          return declaredTestsMap ? (declaredTestsMap[name] || null) : null;
        };
        if (decl) {
          const haveCmd = new Set(parsed.cmds.map((c) => c.name));
          const requiredNames = [];
          if (sel.static) requiredNames.push('types', 'lint');
          if (sel.mode !== 'tool-scoped') requiredNames.push(...(sel.suites === '*' ? decl.suites : sel.suites));
          cmds = requiredNames
            .filter((n) => haveCmd.has(n) || subsetCommandFor(n) !== null || declaredCommandFor(n) !== null)
            .map((n) => {
              const subset = subsetCommandFor(n);
              if (haveCmd.has(n)) {
                const given = parsed.cmds.find((c) => c.name === n);
                return subset === null ? given : { ...given, command: subset };
              }
              // Declared-only (no --cmd): build a fresh entry from the
              // declaration's own command, picking up any --cmd-env bound to
              // this name even though no --cmd named it (#3022 deliverable 3).
              const envEntries = (parsed.cmdEnvs || []).filter((e) => e.name === n);
              const env = envEntries.length ? Object.fromEntries(envEntries.map((e) => [e.key, e.value])) : null;
              return { name: n, command: subset === null ? declaredCommandFor(n) : subset, ...(env ? { env } : {}) };
            });
          if (sel.mode === 'tool-scoped') {
            const testsEnv = envOf('tests');
            toolScopedCommand = decl.checks.tests.replace(/\{base\}/g, resolvedBase);
            cmds = cmds.concat([{
              name: 'tests', command: toolScopedCommand, ...(testsEnv ? { env: testsEnv } : {}),
            }]);
          }
        }

        // H2 (review, narrowed #3022): a check set that leaves out a name the
        // selection itself requires is a usage error, not a silently-partial
        // run — every suite/static check the selection says must run has to
        // come from one source or the other: a declared command (map-form
        // tests, or checks.types/checks.lint) or a --cmd of the same name
        // (minus `tests` under tool-scoped, which is synthesized from
        // decl.checks.tests rather than either source above). An impact subset
        // (#4024) is satisfied by impact.command.
        if (decl && sel.mode !== 'none') {
          const suiteNames = sel.suites === '*' ? decl.suites : sel.suites;
          // Unchanged from before #3022: types/lint are only ever required when
          // the declaration itself declares a command for them — a project with
          // no checks.types/checks.lint at all simply has no static check in
          // its suite, --scope or not, regardless of sel.static.
          const staticNames = sel.static ? ['types', 'lint'].filter((k) => decl.checks[k] !== null) : [];
          let required = [...suiteNames, ...staticNames];
          if (sel.mode === 'tool-scoped') required = required.filter((n) => n !== 'tests');
          const have = new Set(parsed.cmds.map((c) => c.name));
          const missing = required.filter((n) => !have.has(n) && subsetCommandFor(n) === null && declaredCommandFor(n) === null);
          if (missing.length) {
            scopeUsageExit(`--scope: mode ${sel.mode} requires --cmd for: ${missing.join(', ')}`);
            return;
          }
        }
      }
    }
    // #3022: a --cmd-env naming neither a --cmd nor a declared suite is a
    // usage error args.js couldn't rule out on its own (no fs access to
    // read the declaration) — now that decl is loaded, name it the same way
    // args.js already names the --cmd-only case.
    // #5075: checked against every --cmd and declared name, not the selected set, so a run
    // that selects nothing (a bookkeeping-only `none`) or deselects a suite still accepts it.
    const knownCheckNames = new Set([
      ...parsed.cmds.map((c) => c.name),
      ...(decl ? [...decl.suites, ...['types', 'lint'].filter((k) => decl.checks[k] !== null && decl.checks[k] !== undefined)] : []),
    ]);
    const unboundCmdEnv = (parsed.cmdEnvs || []).find((e) => !knownCheckNames.has(e.name));
    if (unboundCmdEnv) {
      scopeUsageExit(`--scope: --cmd-env "${unboundCmdEnv.name}" names no check (declared or --cmd: ${[...knownCheckNames].join(', ') || 'none'})`);
      return;
    }
    // #4024: the subset list, one path per line — written only once no usage
    // error can still stop the run.
    if (impactSubset) fs.writeFileSync(impactSubset.listPath, `${impactSubset.files.join('\n')}\n`);
  }

  // #2987 + #3757: the stamp's dirty is start OR end, so the generated-path
  // exemption must cover the start read too — a non-generated edit reverted
  // mid-run still disqualifies. Read here, after --scope but before any check
  // runs; only when a declaration names `generated` globs at all.
  const startDirtyPaths = decl && decl.generated.length && startGit.dirty === true ? dirtyFilePaths(undefined, scopeStatusRead) : [];

  // #5119: the machine-wide suite slot. Its count is the declaration's
  // concurrency.suiteSlots (under --scope the declaration read above, else
  // the default one), then --default-suite-slots, then 1. A nested run
  // (inheriting CT_TEST_SUITE_SLOT_HELD=1) takes no slot, so it never reads
  // the default one. Every hold below passes `track` to its spawns, so a
  // signal mid-hold stops the running checks' process trees (stopTrees:
  // the signal, a grace for their own teardown, then a kill) before the slot
  // is freed; an unheld run never tracks, keeping today's spawn options exactly.
  const nestedRun = process.env.CT_TEST_SUITE_SLOT_HELD === '1';
  // #5150: the concurrency block is read once per run (memoized) — it feeds the
  // slot count here and baseline adjudication below, so an invalid default
  // declaration prints its one `concurrency ignored` line once.
  let concurrencyBlock = null;
  const concurrencyOf = () => {
    if (concurrencyBlock === null) {
      concurrencyBlock = decl ? decl.concurrency : defaultConcurrency(parsed.cwd || process.cwd());
    }
    return concurrencyBlock;
  };
  const { slots, source: slotSource } = resolveSuiteSlots({
    declared: decl ? decl.concurrency.suiteSlots : (nestedRun ? null : concurrencyOf().suiteSlots),
    flag: parsed.defaultSuiteSlots,
  });
  // #6860: the machine-wide heavy-run lane. "Set a limit" is the declaration's concurrency.suiteSlots or the
  // verify-suite-slots entry's source for the checks' repository, never --default-suite-slots (which still sets
  // the count). With no limit, a call the lane already holds takes no slot: every hold below is then a lane-held
  // hold, which slotHeld reads as no slot. The lane answer (a look of up to 1 s) is asked once, on first use.
  const runCwd = parsed.cwd || process.cwd();
  const laneRunMode = nestedRun ? 'off' : laneMode({ env: process.env });
  let limitSet = true;
  if (laneRunMode !== 'off') {
    const top = reads.locations(runCwd).toplevel;
    const root = top ? canonicalRealpath(top) : null;
    // Without --scope, lane.js's one definition of the default declaration read, as test-run.js and
    // tools/run-tests.js use: one that exists but does not parse or validate may carry a limit, so it counts as one.
    const declaredSlots = decl ? decl.concurrency.suiteSlots : (top ? readDeclaredSlots(root) : concurrencyOf().suiteSlots);
    limitSet = readLimitSet({ root, env: process.env, declaredSlots, policyEntry: top ? undefined : null });
  }
  let laneAnswer = null;
  const laneHolds = () => {
    if (laneAnswer === null) laneAnswer = laneHoldsCall({ pid: process.pid, env: process.env, limitSet, mode: laneRunMode }) !== null;
    return laneAnswer;
  };
  const slotHeld = (h) => (h && !h.laneHeld ? h : null);
  // The lane's name for this gate call comes from where it was typed (process.cwd()); every lane read and write
  // below uses the checks' repository (runCwd), so the gate row, the lane entry and both notices share one key.
  const gateName = laneRunMode === 'off' ? null
    : ownCallName({ cwd: process.cwd(), words: ['node', process.argv[1], ...process.argv.slice(2)] });
  let laneRepo = null;
  if (laneRunMode !== 'off') {
    try { laneRepo = repositoryOf(runCwd); } catch { /* the lane fails open: no key, no notice */ }
  }
  const track = new Set();
  const killTracked = (signal) => stopTrees(track, signal);
  // A signal during the checks runs killAndClean and then exits, so the gate's lane entry (taken later; set below) is released there too.
  let releaseLaneOnSignal = () => {};
  // the checks' counter run folders go with them: collect never runs once the signal handler exits
  const killAndClean = (signal) => {
    try {
      killTracked(signal);
    } finally {
      try {
        removeActiveRuns();
      } finally {
        releaseLaneOnSignal();
      }
    }
  };
  // Every hold's queue wait, summed: the verify event carries it, so the
  // timing derivation counts this run's work, not its wait (report.durationMs
  // stays wall-clock).
  let slotWaitedMs = 0;
  // `files` is the hold's test-file count for the wait log, null when unknown (#5761).
  const holdFor = (lane, files = null) => {
    const hold = holdSlot({
      lane, slots, source: slotSource, files, beforeRelease: killAndClean, limitSet, laneHolds,
    });
    if (hold) slotWaitedMs += hold.waitedMs;
    return hold && hold.laneHeld ? withInterruptCleanup(hold) : hold;
  };
  const trackedRunOne = (args) => runOne({ ...args, track });
  // A lane-held hold registers no signal handler (holdSlot), so the run installs a slot hold's interrupt teardown
  // itself: its spawns stay tracked, and a signal stops the tracked checks and their counter folders, then exits
  // with 128 + n unless a later listener (adjudicate()'s, which removes its scratch worktree) is left to exit.
  function withInterruptCleanup(hold) {
    let removeTeardown = () => {};
    const release = () => {
      removeTeardown();
      hold.release();
    };
    removeTeardown = installSignalTeardown({ beforeRelease: killAndClean, release });
    return { ...hold, release };
  }

  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  // Flaky retry (#1925): only a --scope run ever classifies or retries;
  // without --scope every failure is byte-for-byte today's. Eligible checks
  // are `tests` or a declared suite — never types/lint (run.js never offers
  // those to the hook either). The decision is recorded on the check whether
  // or not a retry ran, and whether or not `flaky.files` lists anything —
  // an empty/absent `flaky` declaration still needs a `retryDecision.reason`
  // recorded so #2026's no-parse/unlisted isolation-path selection has a
  // signal to read (`planRetry` already returns `retry: false` for an empty
  // allowlist, so gating classification on `flaky.files.length > 0` only
  // ever suppressed the decision, never changed whether a retry could run).
  // Checks run in --cwd, so their logs' absolute frames sit under it, not under process.cwd().
  const logCwd = parsed.cwd || process.cwd();
  const retryHook = async (result, ctx) => {
    if (!decl) return result;
    // `result.name === 'tests'` is belt-and-braces here: the --cmd-vs-
    // declaration check earlier already rejects an undeclared `tests`, and
    // tool-scoped mode's synthesized `tests` is always declared — so this
    // disjunct never actually widens eligibility beyond decl.suites.
    if (!(result.name === 'tests' || decl.suites.includes(result.name))) return result;
    let text = '';
    try { text = fs.readFileSync(result.logPath, 'utf8'); } catch { return { ...result, retryDecision: { retry: false, reason: 'unreadable-log' } }; }
    const plain = stripAnsi(text);
    const family = sniffFamily(plain);
    const failingFiles = extractFailingFiles(plain, family, { cwd: logCwd });
    const unattributedCount = unattributedFailureCount(plain, family, { cwd: logCwd });
    const plan = planRetry({
      failingFiles, flaky: decl.flaky, retry: decl.retry, suite: result.name, unattributedCount, family,
    });
    const decision = plan.retry ? { retry: true, files: plan.files } : { retry: false, reason: plan.reason };
    if (!plan.retry) return { ...result, retryDecision: decision };
    // #5119: inside runChecks the checks' slot is already held (ctx.track set
    // while it is); a CI-answered suite's retry runs outside it, so it takes a
    // slot of its own — only once a retry will actually spawn: the quick lane
    // for at most QUICK_MAX_FILES files (#5761), the subset lane otherwise.
    const retryHold = ctx.ownSlot
      ? holdFor(isQuickFileCount(plan.files.length) ? 'quick' : 'subset', plan.files.length)
      : null;
    try {
      const retried = await runRetries({
        check: result, plan, maxRetries: decl.flaky.maxRetries,
        logDir: ctx.logDir, runOne: (ctx.track || retryHold) ? trackedRunOne : runOne, spawnImpl: ctx.spawnImpl, now: ctx.now, cwd: ctx.cwd, env: envOf(result.name), measure: { files: countedFiles, root: countedRoot },
      });
      // The retry's own hold is recorded on the retried check, as `retrySlot` —
      // report.slot stays the checks' hold alone.
      return { ...retried, retryDecision: decision, ...(slotHeld(retryHold) ? { retrySlot: slotReport(retryHold) } : {}) };
    } finally {
      if (retryHold) retryHold.release();
    }
  };
  // #4347: a suite whose declaration names a `ci` source takes its verdict
  // from the PR's CI job on HEAD instead of running here — the CI job ran the
  // whole suite, so it also stands in for an impact subset — on a tree CI
  // actually saw (clean at start). Every other outcome is a named fallback in
  // report.json's `ci`, and the suite runs locally exactly as selected.
  // #5369: under a declaration with localRuns "on-request" a CI-declared suite
  // never falls back to a local run — the first one CI cannot answer stops the
  // run with no verdict (exit 3, below), the later ones are not consulted, and
  // --local skips CI for all of them. #5800: a HEAD that is not on the remote
  // stops the run the same way under any declaration; every other fallback
  // without the key runs the suite here and is announced on stderr first. A red
  // answer's flaky retry is deferred until every suite answered, so "no
  // verdict yet" is decided before any retry. A tree dirty only in inert paths
  // (inertDirtyPaths, #5234) counts as clean for CI sourcing; the stamp still
  // records the real dirty state. #6607: under ciSkipped "not-needed" a skipped
  // declared job on a non-draft PR is CI's verdict — no suite runs here, and
  // the entry carries notNeeded. #5173: a draft-time skip names the PR and its
  // remedy through describeFallback in every printed line, and `draftPr:
  // "mark-ready"` lets fetchCiVerdict mark the PR ready once per invocation.
  const onRequest = Boolean(decl && decl.localRuns === 'on-request');
  const ciAttempts = [];
  const ciResults = [];
  const deferredRetries = new Set();
  const retryCtx = {
    logDir, spawnImpl: spawn, now: Date.now, cwd: parsed.cwd, ownSlot: true,
  };
  if (decl && decl.ci && sel && !parsed.stampSuite && sel.mode !== 'none') {
    let stopped = false;
    let announced = false;
    const sharedVerdicts = new Map();
    // One guard per invocation (#5173): a draft PR is marked ready, or a cancelled run re-run, once, whichever suite asks first.
    const ciOnce = createCiOnce();
    // Under an impact declaration scopeStatusRead is null, so this is a
    // fresh status read after impact.fetch (as for startDirtyPaths); it fails
    // closed.
    const ciDirtyExempt = startGit.dirty === true
      ? inertDirtyPaths(decl, startDirtyPaths && startDirtyPaths.length ? startDirtyPaths : dirtyFilePaths(undefined, scopeStatusRead))
      : null;
    for (const [suite, source] of Object.entries(decl.ci)) {
      if (!cmds.some((c) => c.name === suite)) continue;
      const skipCi = (reason) => ciAttempts.push({
        suite, workflow: source.workflow, job: source.job, used: false, fallback: reason,
        prNumber: null, runId: null, runUrl: null, jobId: null, conclusion: null, waitedMs: 0, dirtyExempt: null,
      });
      if (parsed.local) { skipCi(LOCAL_REQUESTED); continue; }
      if (stopped) { skipCi(NOT_CONSULTED); continue; }
      if (startGit.dirty !== false && ciDirtyExempt === null) {
        skipCi(startGit.dirty === null ? 'tree-state-unreadable' : 'dirty-tree');
        stopped = onRequest;
        continue;
      }
      if (ciDirtyExempt !== null && !announced) {
        announced = true;
        process.stdout.write(`CI: tree dirty only in inert paths (${ciDirtyExempt.join(', ')}) — taking CI verdicts on HEAD\n`);
      }
      // One job may answer several checks: read it once, share the verdict.
      const sharedKey = [source.workflow, source.job, source.waitSeconds, source.pollSeconds].join('\u0000');
      const prev = sharedVerdicts.get(sharedKey);
      const verdict = prev ? reuseCiVerdict(prev, suite, logDir) : await fetchCiVerdict({
        suite, source, headSha: startSha, logDir, localRoot: logCwd, cwd: parsed.cwd || process.cwd(), localRuns: decl.localRuns, ciSkipped: decl.ciSkipped,
        draftPr: decl.draftPr, once: ciOnce, onNotice: (line) => process.stdout.write(`${line}\n`),
      });
      if (!prev) sharedVerdicts.set(sharedKey, verdict);
      verdict.ci.dirtyExempt = ciDirtyExempt;
      ciAttempts.push(verdict.ci);
      if (!verdict.used) { stopped = onRequest || verdict.ci.fallback === HEAD_NOT_PUSHED; continue; }
      const ciResult = { ...verdict.result, ci: { runId: verdict.ci.runId, runUrl: verdict.ci.runUrl, jobId: verdict.ci.jobId } };
      if (ciResult.exitCode === 0) ciResults.push(ciResult);
      else if (verdict.ci.logUnavailable) ciResults.push({ ...ciResult, retryDecision: { retry: false, reason: 'ci-log-unavailable' } });
      else if (onRequest) { ciResults.push(ciResult); deferredRetries.add(ciResult); }
      else ciResults.push(await retryHook(ciResult, retryCtx));
    }
  }
  // A CI attempt CI could not answer (not skipped by --local, not left unconsulted).
  const isCiNoAnswer = (a) => !a.used && a.fallback !== LOCAL_REQUESTED && a.fallback !== NOT_CONSULTED;
  const noVerdict = ciAttempts.find((a) => isCiNoAnswer(a) && (onRequest || a.fallback === HEAD_NOT_PUSHED));
  if (noVerdict) {
    // No check ran, so no report, no stamp and no slot: a report left by an
    // earlier run would read as this run's answer.
    process.stderr.write(`${noVerdictLines(noVerdict, startSha).join('\n')}\n`);
    flushStaleWarnings();
    fs.rmSync(jsonPath, { force: true });
    if (parsed.run) {
      writeVerifyEvent(parsed.run, {
        mode: sel.mode,
        suitesRun: [],
        durationMs: Date.now() - startMs,
        slotWaitedMs: 0,
        pass: null,
        noVerdict: true,
        baselineAdjudicated: null,
        preExistingAdjudicated: null,
        sha: startSha,
        flakyRetried: [],
        reportPath: null,
        ...impactEventFields(sel),
        ci: ciEventEntries(ciAttempts),
        local: false,
      });
    }
    process.exitCode = EXIT_NO_VERDICT;
    return;
  }
  // #5800: a suite CI could not answer runs here without the key — say so before
  // any check starts. Held to this point so an exit-3 run never prints one.
  if (!onRequest) {
    for (const a of ciAttempts.filter(isCiNoAnswer)) {
      process.stderr.write(`verify.js: CI could not answer check "${a.suite}" (${describeFallback(a)}) — running it on this machine\n`);
    }
  }
  flushStaleWarnings();
  for (let i = 0; i < ciResults.length; i += 1) {
    if (deferredRetries.has(ciResults[i])) ciResults[i] = await retryHook(ciResults[i], retryCtx);
  }
  const ciSuites = new Set(ciResults.map((r) => r.name));
  const localCmds = cmds.filter((c) => !ciSuites.has(c.name));
  // runChecks' own order (types/lint, tests, then the rest in --cmd order),
  // with the CI-answered suites back in the places they would have run.
  const stageOf = (name) => {
    if (name === 'types' || name === 'lint') return 0;
    return name === 'tests' ? 1 : 2;
  };
  const cmdIndex = (name) => cmds.findIndex((c) => c.name === name);
  // #5119: the checks queue for one slot, held through runChecks so flaky
  // retries run under it, and released before adjudication takes its own.
  // The lane follows the commands that run: any local suite running a full
  // command (anything but the impact subset or tool-scoped's tests command)
  // takes the full lane; types/lint and narrowed suites queue as subset.
  // #5368: a declared suite listed in subsetLaneSuites runs its own small
  // command, so it queues as subset too — unless a --cmd of that name replaced
  // the declared command.
  // #5761: a run whose every local check is such a listed suite or the impact
  // subset of at most QUICK_MAX_FILES files takes the quick lane; the wait log
  // gets the subset's file count only when it is the hold's one local check.
  const subsetLaneNames = new Set(decl ? decl.subsetLaneSuites : []);
  const cmdNames = new Set(parsed.cmds.map((c) => c.name));
  const isListed = (c) => subsetLaneNames.has(c.name) && !cmdNames.has(c.name);
  const isImpact = (c) => Boolean(impactSubset) && c.command === impactSubset.command;
  let checksHold = null;
  let checksLane = null;
  let checksLaneStartMs = 0;
  const checkSpans = new Map();
  let gateFields = null;
  let ranChecks = [];
  if (!(sel && sel.mode === 'none') && (localCmds.length || !ciResults.length)) {
    const fullSuiteRuns = localCmds.some((c) => c.name !== 'types' && c.name !== 'lint'
      && !isImpact(c) && c.command !== toolScopedCommand && !isListed(c));
    const quick = localCmds.length > 0
      && localCmds.every((c) => isListed(c) || (isImpact(c) && isQuickFileCount(impactSubset.files.length)));
    const files = localCmds.length === 1 && isImpact(localCmds[0]) ? impactSubset.files.length : null;
    checksHold = holdFor(chooseLane({ localCheckCount: localCmds.length, fullSuiteRuns, quick }), files);
    // #6860: in a repository that set a limit, the checks' hold (only it: a retry's and adjudication's holds keep
    // their slot alone) takes the lane after its slot — one kind "self" entry and one run line per gate call.
    if (slotHeld(checksHold) && limitSet && laneRunMode !== 'off') {
      // A first run has no measured gate row; the per-slot worker cap is what the slot already allows this run.
      checksLane = takeLaneAfterSlot({
        cwd: runCwd, name: gateName, weight: rowWeight({ cwd: runCwd, name: gateName, env: process.env }) ?? workerCap(coreCount(), slots), mode: laneRunMode, env: process.env,
      });
      checksLaneStartMs = Date.now();
      releaseLaneOnSignal = () => checksLane.release({ wallMs: Date.now() - checksLaneStartMs, cpuMs: 0 });
    }
    // #6629: a nested gate (HELD=1 inherited) leaves its checks untouched.
    const routed = nestedRun || !localCmds.length
      ? { cmds: localCmds, fields: null, files: [], root: null }
      : routeGateChecks(localCmds, { cwd: parsed.cwd || process.cwd(), slots, lane: slotHeld(checksHold) ? checksHold.lane : null });
    countedFiles = routed.files;
    countedRoot = routed.root;
    gateFields = routed.fields && routed.fields.size ? routed.fields : null;
    if (routed.envs) for (const [name, env] of routed.envs) routedEnvs.set(name, env);
    try {
      ranChecks = await runChecks({
        // #3511: any --baseline run needs every suite's evidence — a fail-fast
        // skip makes the adjudicator refuse (baseline.js), so suites keep running.
        cmds: routed.cmds, logDir, retry: retryHook, cwd: parsed.cwd, continueSuitesAfterFailure: Boolean(parsed.baseline), measure: { files: countedFiles, root: countedRoot },
        track: checksHold ? track : null, onSpan: (s) => checkSpans.set(s.name, s),
      });
    } finally {
      if (checksLane) {
        checksLane.release({
          wallMs: Date.now() - checksLaneStartMs,
          cpuMs: ranChecks.reduce((n, c) => n + (c.cost && !c.cost.unavailable ? c.cost.cpuUserMs + c.cost.cpuSystemMs : 0), 0),
        });
      }
      if (checksHold) checksHold.release();
    }
  }
  const ordered = ciResults.length
    ? [...ranChecks, ...ciResults].sort((a, b) => (stageOf(a.name) - stageOf(b.name)) || (cmdIndex(a.name) - cmdIndex(b.name)))
    : ranChecks;
  const results = ordered.map(enrich).map((c) => {
    // #1837: countsUnparsed is real report content only when a count stamp
    // is actually in play — never disable the comparison silently, but also
    // never surface the field when there is no comparison to have skipped.
    const { countsFamily, ...rest } = c;
    return countStampPath && countsFamily !== undefined
      ? { ...rest, countsUnparsed: { family: countsFamily } }
      : rest;
  });
  const retriedFiles = [...new Set(results.flatMap((c) => c.flakyRetried || []))];

  // Baseline adjudication (#3043): only a run with a raw failure and a
  // caller-supplied --baseline re-runs the failing files (at base in a scratch
  // worktree, in isolation at HEAD). report.pass stays raw; the verdict is
  // report.baselineAdjudicated and, on a pass, the stamp's baseline marker.
  // The base adjudicated against is the merge-base of HEAD and the ref (#3810).
  const rawPass = results.filter((c) => !c.skipped).every((c) => c.exitCode === 0);
  let baselineAdjudicated = null;
  if (parsed.baseline && !rawPass) {
    function notAdjudicated(reason) {
      return { base: parsed.baseline, baseSha, baseRef: parsed.baseline, eligible: false, reason };
    }
    try {
      // A base that equals or contains HEAD (`--baseline HEAD`, the branch's
      // own pushed remote, a post-merge integration branch) fails exactly
      // where HEAD fails — comparing against it would pass everything.
      if (bgit.isAncestor('HEAD', baseSha)) {
        baselineAdjudicated = notAdjudicated(`base ${parsed.baseline} (${baseSha.slice(0, 9)}) already contains HEAD — nothing to compare against`);
      } else {
        const mergeBaseSha = bgit.mergeBase('HEAD', baseSha);
        if (mergeBaseSha === null) {
          // #3810: no fork point to adjudicate against — unrelated histories, or
          // a shallow clone that never fetched it (worded for the cause).
          baselineAdjudicated = notAdjudicated(bgit.isShallow()
            ? `no merge-base between HEAD and ${parsed.baseline} — shallow clone, fork point not fetched (deepen or unshallow the fetch)`
            : `no merge-base between HEAD and ${parsed.baseline} — nothing to compare against`);
        } else {
          // #3810: adjudicate against the merge-base with HEAD (the fork point),
          // not the ref's tip — a moved integration branch that fixed a failure
          // must not make the inherited failure look attributable.
          // #5119: adjudication (its base-side full run included) always
          // queues for a full-lane slot of its own, whatever lane the checks
          // took — the checks' slot is already released, so no process ever
          // holds one slot while it waits for another. Like a CI suite's
          // retry, it takes the slot only once a rerun will actually spawn:
          // adjudicate() calls takeSlot just before its first spawn, so a run
          // it refuses on sight never queues behind every full-lane holder.
          let adjHold = null;
          // The suites ran since the last location read, and adjudication mutates the checkout: it adds and removes a scratch
          // worktree (a slot path's leftover too) and reruns files at HEAD, which may commit. Drop every memo before it, so
          // the repo root and common dir it asks for are read once after the suites, and again after its last mutation.
          reads.invalidate();
          try {
            // Read before adjudicate() can refuse on sight: a refused nested run with an invalid
            // default declaration still prints its one `concurrency ignored` line (#5150).
            const declaredConcurrency = concurrencyOf();
            const adjudicated = await adjudicate({
              concurrency: declaredConcurrency.reruns,
              timeoutPatterns: declaredConcurrency.timeoutPatterns,
              checks: results,
              baselineCmds: baselineCmdMap,
              base: mergeBaseSha,
              baseSha: mergeBaseSha,
              cwd: parsed.cwd,
              logDir,
              runOne: (args) => (adjHold ? trackedRunOne(args) : runOne(args)),
              spawnImpl: spawn,
              envOf,
              timeoutOf,
              fileTimeoutOf,
              git: bgit,
              computeFixed: !parsed.noBaselineFixed,
              takeSlot: () => {
                adjHold = holdFor('full');
                // A lane-held hold is no slot: adjudicate() then takes a fresh ct-verify-base-* scratch path.
                return slotHeld(adjHold) ? { index: adjHold.index, base: adjHold.base } : null;
              },
            });
            baselineAdjudicated = {
              ...adjudicated,
              baseRef: parsed.baseline,
              ...(slotHeld(adjHold) ? { slot: slotReport(adjHold) } : {}),
            };
          } finally {
            if (adjHold) adjHold.release();
            // Defensive: the end read below clears the memo again and nothing reads between, so this keeps any
            // read added between adjudication and the end read fresh.
            reads.invalidate();
          }
        }
      }
    } catch (err) {
      // Fail closed: an adjudicator crash (e.g. the scratch worktree could not
      // be created) is "not adjudicated", never a pass and never a lost report.
      baselineAdjudicated = notAdjudicated(`adjudication error: ${String((err && err.message) || err)}`);
    }
  }
  const adjudicatedPass = Boolean(baselineAdjudicated && baselineAdjudicated.verdict === 'pass');

  // Declared-pre-existing-failures adjudication (#3129): a sibling to the
  // --baseline path above, but declarative rather than re-run — a project's
  // verify-scope.json names known-failing test files/patterns (e.g. a
  // shallow clone's precondition tests) under `preExisting`, and a run whose
  // ENTIRE failing-file set is covered by that allowlist is adjudicated as
  // passing without re-running anything. Gated on `decl` (the declaration
  // this field lives in) and `!adjudicatedPass` — no need to also adjudicate
  // a run --baseline already passed. Failing files are extracted the same
  // way retryHook extracts them for flaky.files (extractFailingFiles,
  // `[]` on no-parse) — fail-closed: a check whose failure names no file at
  // all (no-parse) makes the whole run ineligible, never "covered". #3481:
  // a named-file list is only complete when the log's failure accounting is
  // (the same guard flaky retry applies, planRetry #3066/#3204): a family with
  // no accounting guard refuses, and so does any failure no named file accounts for
  // or a runner-level error line the count cannot see (baseline.js's RUNNER_ERROR_RE).
  let preExistingAdjudicated = null;
  if (decl && decl.preExisting && decl.preExisting.length && !rawPass && !adjudicatedPass) {
    const failingChecks = results.filter((c) => !c.skipped && c.exitCode !== 0);
    let noParse = false;
    let noGuardFamily = null;
    let unattributedTotal = 0;
    let runnerError = false;
    const allFailingFiles = [];
    for (const check of failingChecks) {
      let text;
      try { text = fs.readFileSync(check.logPath, 'utf8'); } catch { noParse = true; continue; }
      const plain = stripAnsi(text);
      const family = sniffFamily(plain);
      const checkFiles = extractFailingFiles(plain, family, { cwd: logCwd });
      if (checkFiles.length === 0) { noParse = true; continue; }
      allFailingFiles.push(...checkFiles);
      const unattributedCount = unattributedFailureCount(plain, family, { cwd: logCwd });
      if (unattributedCount === null) noGuardFamily = noGuardFamily ?? family;
      else unattributedTotal += unattributedCount;
      // Node reports a runner-level error beside a failing test only as this log line (baseline.js).
      if (RUNNER_ERROR_RE.test(plain)) runnerError = true;
    }
    let refusal = null;
    if (noParse) refusal = 'no-parse';
    else if (noGuardFamily !== null) refusal = `no-accounting-guard: ${noGuardFamily}`;
    else if (unattributedTotal > 0) refusal = `unattributed-failures: ${unattributedTotal}`;
    else if (runnerError) refusal = 'runner-error';
    if (refusal) {
      preExistingAdjudicated = { declared: decl.preExisting, eligible: false, reason: refusal };
    } else {
      const verdict = matchPreExisting({ failingFiles: allFailingFiles, preExisting: decl.preExisting });
      // #3313: report-only new/fixed beside the verdict — never read by the pass logic below.
      // sel is null under --stamp-suite (no scope selection runs, see #3002 above):
      // a chunk covers a caller-chosen subset, never every suite, so it reports
      // as a non-full mode (#4040: dereferencing sel.mode there threw before the
      // failing check's per-suite record was cleared).
      const split = newAndFixed({
        verdict, failingFiles: allFailingFiles, preExisting: decl.preExisting, mode: sel ? sel.mode : STAMP_SUITE_MODE, allRan: results.every((c) => !c.skipped), listTracked: () => trackedFiles(logCwd),
      });
      preExistingAdjudicated = verdict.eligible
        ? { declared: decl.preExisting, matched: verdict.matched, ...split }
        : { declared: decl.preExisting, eligible: false, reason: verdict.reason, ...split };
    }
  }
  const preExistingPass = Boolean(preExistingAdjudicated && preExistingAdjudicated.matched);

  // #3757: moved is sha-only on purpose — checks routinely leave untracked artifacts, and --stamp-status already refuses a dirty tree.
  // Read after both adjudications: they re-run failing files, so a commit landing during them must count as moved.
  // The suites, retries, adjudication and impact fetches all ran since the start read, and any of them may have
  // dirtied the tree or moved HEAD: drop every memo so this read asks git again.
  reads.invalidate();
  const endGit = reads.treeState(process.cwd());
  const treeMoved = startSha !== null && endGit.sha !== startSha;
  // The verified commit is the start sha; dirty is start OR end, so edits reverted mid-run still leave the stamp dirty.
  // An unreadable status on either side stays null — one clean read never vouches for a read that failed.
  let dirty;
  if (startGit.dirty === true || endGit.dirty === true) {
    dirty = true;
  } else if (startGit.dirty === null || endGit.dirty === null) {
    dirty = null;
  } else {
    dirty = false;
  }
  const git = { sha: startSha, dirty };

  // Suite-count regression stamp (#881, IL-84): the "tests" check's own
  // parsed count is compared against the previous run's persisted count.
  // --count-stamp is caller-resolved (verification.md Step 2) or defaults
  // under the git dir (#1921); outside a checkout with no flag, persistence
  // and comparison are disabled entirely.
  const testsCheck = results.find((c) => c.name === 'tests' && !c.skipped);
  const currentCount = testsCheck && testsCheck.counts && typeof testsCheck.counts.tests === 'number'
    ? { tests: testsCheck.counts.tests, sha: git.sha, recordedAt: startedAt }
    : null;
  let testCountRegression = null;
  let flakyEscalation = [];
  // Review fix (#3062): which onAllowlist:false files actually got a staged
  // proposal written (only ever inside the --run-anchored block below) —
  // the caveat-rendering loop reads this regardless of whether that block
  // ran at all, so a run with no anchored --run never claims a pending
  // proposal that was never staged.
  const stagedFlakyFiles = new Set();
  // H3 (review): a narrowed run's "tests" count is not comparable to a full
  // run's baseline — comparing it would fire a false CAVEAT, and persisting
  // it would silently corrupt the baseline the next full run reads against.
  // The flaky hit map (#1925) is the exception: it moves on any run that
  // retried, but only ever alongside a still-valid baseline — a non-full run
  // with no prior stamp has no `tests` to write and persists nothing.
  if (countStampPath) {
    const fullMode = !sel || sel.mode === 'full';
    const previousCount = readCountStamp(countStampPath);
    if (fullMode) testCountRegression = detectRegression(previousCount, currentCount);
    // decl === null means no declaration was read at all (no --scope — a
    // --scope with a missing file is now a hard usage error, #3017, so it
    // never reaches here) — that is not the same as "the allowlist is
    // empty" (parse-signal discipline), so nextFlakyHits gets null rather
    // than [] and carries every prior hit count forward as-is.
    const allowlist = decl ? decl.flaky.files : null;
    // #3062: a baseline-adjudicated flaky file counts toward flakyHits
    // exactly as a retried allowlisted file does — adjudication is eligible
    // only on a failing raw run (parsed.baseline && !rawPass, above), so
    // flakyPassed is only ever non-empty there.
    const baselineFlakyPassed = (baselineAdjudicated && baselineAdjudicated.eligible && Array.isArray(baselineAdjudicated.flakyPassed))
      ? baselineAdjudicated.flakyPassed : [];
    const flaggedFiles = [...new Set([...retriedFiles, ...baselineFlakyPassed])];
    const hits = nextFlakyHits(previousCount, flaggedFiles, allowlist);
    // Review fix (#3062): onAllowlist classification must not depend on
    // --scope having been passed — baseline adjudication (unlike the
    // scope/retry path above) runs independently of --scope, so the
    // canonical no-scope `--baseline` invocation (test/verification.md) was
    // classifying every escalated file onAllowlist:false, including a file
    // genuinely declared in flaky.files, since `allowlist` is always null
    // without --scope. A best-effort, scope-independent read of the
    // conventional declaration path, used only for this classification —
    // never substituted for `decl` itself, which still gates scope
    // selection, retries, and the hit-count pruning above unchanged.
    const classificationAllowlist = decl ? decl.flaky.files : (() => {
      const read = readDeclaration('.claude-tweaks/verify-scope.json');
      return (read.ok && read.decl) ? read.decl.flaky.files : null;
    })();
    flakyEscalation = flakyEscalations(hits, classificationAllowlist);
    let toWrite = null;
    if (fullMode && currentCount !== null) toWrite = { ...currentCount, flakyHits: hits };
    // Deliberately NOT gated on `!fullMode`: a full run with a retry but an
    // unparseable count (currentCount === null) still persists the hit
    // under the previous baseline (H3-safe), and gating it here would make
    // the escalation counter lossy exactly when suite output stops parsing.
    else if (flaggedFiles.length > 0 && previousCount !== null) toWrite = { ...previousCount, flakyHits: hits };
    if (toWrite !== null) {
      // Fail-toward-absence on the write side too (readStamp already does
      // this on read): a stamp-write failure (ENOSPC, EACCES, a
      // --count-stamp path whose parent directory doesn't exist) must never
      // crash the whole run and discard an otherwise-passing report — this
      // is a caveat/surfacing mechanism, not a hard gate (count-stamp.js's
      // own stated intent). report.json's own write below is deliberately
      // unguarded: it IS the run's output, so a failure there must surface.
      try {
        fs.mkdirSync(path.dirname(countStampPath), { recursive: true });
        writeFileAtomic(countStampPath, `${JSON.stringify(toWrite, null, 2)}\n`);
      } catch { /* best-effort persistence; next run simply has no baseline */ }
    }
  }

  const mode = sel ? sel.mode : 'full';
  // L16 (review): report.json's scope.suites is always an array, never the
  // internal '*' shorthand scope.js uses — the declared suite list when the
  // declaration says "everything", else the actual --cmd names run when
  // there is no declaration at all to name them.
  let scopeSuites = null;
  if (sel) {
    if (sel.suites !== '*') {
      scopeSuites = sel.suites;
    } else if (decl) {
      scopeSuites = decl.suites;
    } else {
      scopeSuites = cmds.filter((c) => c.name !== 'types' && c.name !== 'lint').map((c) => c.name);
    }
  }

  // #4024: present only for an impact declaration — selection plus the map
  // and list it ran from.
  // The map fields read the lazily loaded context only when selection loaded it.
  const mapRead = impactCtx !== null && impactCtx.loaded;
  const impactReport = sel && sel.impact ? {
    ...sel.impact,
    mapPath: mapRead ? impactCtx.mapPath : null,
    mapCommit: mapRead ? impactCtx.mapCommit : null,
    mapAgeCommits: mapRead ? impactCtx.distance : null,
    mapDirty: mapRead ? impactCtx.mapDirty : null,
    fetch: mapRead ? impactCtx.fetch : null,
    listPath: impactSubset ? impactSubset.listPath : null,
    selectedFiles: impactSubset ? impactSubset.files : null,
  } : null;
  const report = composeReport({
    checks: results, startedAt, durationMs: Date.now() - startMs, git, testCountRegression,
    scope: sel ? { mode: sel.mode, suites: scopeSuites, static: sel.static, base: resolvedBase, unmatched: sel.unmatched, changedFiles: files, matched: sel.matched, mergeNarrowing: narrowing ? { ref: narrowing.ref, excluded: narrowing.excluded.length, excludedFiles: narrowing.excluded } : null, ...(impactReport ? { impact: impactReport } : {}) } : null,
    flakyEscalation, baselineAdjudicated, preExistingAdjudicated, testRuns: testRunsFor(decl ? decl.testRuns : null, decl ? decl.checks.tests : null),
  });
  // The exit code and the pass stamp follow the adjudicated verdict; the
  // report's own `pass` stays the raw "every check exited 0". The verdict is
  // also recorded as `effectivePass` (#3316) — added here, after composeReport,
  // so a consumer reads it instead of re-deriving it from the adjudication fields.
  const effectivePass = report.pass || adjudicatedPass || preExistingPass;
  report.effectivePass = effectivePass;
  // #3765: report-only — never read by the exit code, the stamp or stamp matching.
  const preExistingUnused = unusedOnPass({
    rawPass, preExisting: decl ? decl.preExisting : null, mode: sel ? sel.mode : STAMP_SUITE_MODE, allRan: results.every((c) => !c.skipped),
  });
  if (preExistingUnused) report.preExistingUnused = preExistingUnused;
  // #4347: one entry per CI-declared suite this run considered — absent when
  // the declaration names no `ci` source, so such a report is unchanged.
  if (ciAttempts.length) report.ci = ciAttempts;
  // #5119: the slot the checks held — absent when they took none.
  if (slotHeld(checksHold)) report.slot = slotReport(checksHold);
  writeReportAtomic(report, jsonPath);
  logCheckCosts(results, parsed.cwd || process.cwd(), gateFields);

  // Verify event (#1928): the runner is the mechanical source for the
  // tasks→test phase boundary (bin/lib/timing/derive.js). Written only when
  // the caller named a run dir; the canonical skill snippet passes
  // --run "$PIPELINE_RUN_DIR" unconditionally, so an unset variable arrives
  // as "" and means "no run". A path that is not anchored under the main
  // checkout's pipelines tree (a worktree-local shadow, [IL-127]) is refused
  // aloud — never written silently, never fatal to the run.
  if (parsed.run) {
    let preExistingVerdict = null;
    if (preExistingAdjudicated) preExistingVerdict = preExistingPass ? 'pass' : 'ineligible';
    const target = writeVerifyEvent(parsed.run, {
      mode: report.scope ? report.scope.mode : 'full',
      suitesRun: results.filter((c) => !c.skipped).map((c) => c.name),
      durationMs: report.durationMs,
      // #5119: the part of durationMs spent queued for a suite slot (0 when none was waited for).
      slotWaitedMs,
      pass: report.pass,
      baselineAdjudicated: baselineAdjudicated ? baselineAdjudicated.verdict || 'ineligible' : null,
      preExistingAdjudicated: preExistingVerdict,
      sha: git.sha,
      flakyRetried: retriedFiles,
      reportPath: jsonPath,
      ...impactEventFields(sel),
      // #5369: what CI answered per declared suite, and whether --local asked to skip it.
      ...(ciAttempts.length ? { ci: ciEventEntries(ciAttempts) } : {}),
      local: parsed.local === true,
    });
    if (target) {
      // #3062: a baseline-flaky file that reaches the escalation threshold
      // without being on flaky.files never joins the allowlist silently —
      // stage a proposal for the Review Console instead (the same
      // writeStagedItem seam materialize.js and dream-scan.js already use
      // for a self-staged bin/ CLI proposal), logged as a STAGED decision so
      // it surfaces there. Best-effort: a staging failure never fails the run.
      for (const e of flakyEscalation.filter((x) => !x.onAllowlist)) {
        try {
          const suite = baselineAdjudicated && baselineAdjudicated.failingByCheck
            ? Object.keys(baselineAdjudicated.failingByCheck).find((name) => baselineAdjudicated.failingByCheck[name].includes(e.file))
            : null;
          let retryNote = '';
          if (suite) {
            retryNote = decl && decl.retry && decl.retry[suite]
              ? ` Suite \`${suite}\` already has a retry command template.`
              : ` Suite \`${suite}\` has no retry command template yet — add one alongside the \`flaky.files\` entry.`;
          }
          const slug = e.file.replace(/\//g, '-');
          const note = `# Staged: add ${e.file} to .claude-tweaks/verify-scope.json's flaky.files\n\n`
            + `\`${e.file}\` has been baseline-flaky ${e.hits} time(s) (failed in the full run, passed in isolation at HEAD) `
            + 'without being listed in `flaky.files` — reached the escalation threshold. Proposed action: add it to '
            + `\`.claude-tweaks/verify-scope.json\`'s \`flaky.files\`.${retryNote} Never applied automatically — review and apply by hand.\n`;
          writeStagedItem({
            runDir: target.dir, id: `flaky-allowlist-${slug}`, sourcePath: 'note.md', content: note,
          });
          stagedFlakyFiles.add(e.file);
          const decisionTarget = resolveDecisionTarget({ runDir: parsed.run });
          if (decisionTarget.ok) {
            appendEntry({
              runDir: parsed.run,
              section: undefined,
              entry: formatEntry({
                status: 'STAGED',
                now: Date.now(),
                step: 'verify',
                text: `Flaky-allowlist proposal: ${e.file} baseline-flaky ${e.hits} times — not on flaky.files. Stage path: staged/flaky-allowlist-${slug}.md.`,
                reversibility: 'high',
              }),
            });
          }
        } catch (err) {
          process.stderr.write(`verify.js: could not stage the flaky-allowlist proposal for ${e.file} (${err && err.message ? err.message : String(err)})\n`);
        }
      }
    }
  }

  // Verification pass stamp (#1921): the runner is the ONLY writer, and only
  // for a passing run of the full resolved set — every --cmd check ran, none
  // was fail-fast skipped (#1784: an agent-written stamp let a failing run
  // stamp a pass). `dirty` never gates the write; --stamp-status's match
  // rule already requires dirty === false. --no-stamp is the caller's
  // declaration that this --cmd set is deliberately partial. The write is
  // best-effort like the count stamp: a stamp failure never fails the run.
  // Under --scope the stamp's scope names exactly what ran; only a full run
  // advances fullSha (#1922); a `none` over a clean, passing non-full pass (scoped, none, static-only or tool-scoped)'s own delta takes
  // that pass's sha as `base` (#5075), fullSha unmoved.
  const fullSet = results.every((c) => !c.skipped);
  // M6 (review): a --scope run at an unchanged HEAD (clean tree, same sha as
  // the prior FULL stamp) never downgrades that stamp. Its own selection
  // legitimately found nothing to do (mode 'none') — that is not evidence
  // the last full pass stopped being true, so the full stamp must stand.
  const unchangedHeadNoop = Boolean(
    sel && sel.mode !== 'full' && priorStamp && priorStamp.scope === 'full'
    && priorStamp.sha === git.sha && git.dirty === false,
  );
  // Belt-and-braces (H2 review): even if a filtered set somehow came out
  // empty for a mode other than 'none' (H2 above should already refuse
  // that as a usage error), never let it stamp — an empty run proves
  // nothing about the checks that mode claims to have covered.
  const emptyNonNoneRun = results.length === 0 && mode !== 'none';
  // #2987: a dirty tree never disqualifies the pass stamp, nor a per-suite
  // record (#3002), when every dirty path matches a declared
  // `.claude-tweaks/verify-scope.json` `generated` glob (a check that
  // regenerates a tracked file — e.g. a build rewriting `next-env.d.ts`).
  // Computed once so both writers below apply the same dirty rule. `decl` is
  // only ever non-null when --scope named a readable declaration; a run with
  // no declaration, or one with no `generated` entries, computes nothing.
  // report.json's own `dirty` (git.dirty, already written) is never touched.
  // #3757: both reads must have succeeded — one clean read never vouches for
  // a read that failed.
  let generatedExempt = null;
  if (decl && decl.generated.length && git.dirty === true && startGit.dirty !== null && endGit.dirty !== null) {
    const endDirtyPaths = endGit.dirty === true ? dirtyFilePaths() : [];
    if (startDirtyPaths !== null && endDirtyPaths !== null) {
      generatedExempt = generatedExemption([...startDirtyPaths, ...endDirtyPaths], decl.generated);
    }
  }
  // An explicit --git-dir redirects logs and the count stamp only; the pass
  // stamp keys on the invoking cwd's HEAD, which may not be that repo's.
  // #3757: a moved tree (treeMoved above) writes no pass stamp — the checks
  // cannot be credited to either snapshot.
  if (
    effectivePass && fullSet && !parsed.noStamp && gitDir && git.sha && !parsed.gitDir
    && !unchangedHeadNoop && !emptyNonNoneRun && !treeMoved
  ) {
    const suitesRun = results.filter((c) => c.name !== 'types' && c.name !== 'lint').map((c) => c.name);
    const stamp = composeStamp({
      report, scope: mode,
      fullSha: mode === 'full' ? git.sha : sel.base,
      base: mode === 'full' ? null : resolvedBase,
      changedFiles: mode === 'full' ? [] : files,
      suitesRun, flakyRetried: retriedFiles, reportPath: path.resolve(jsonPath), at: new Date().toISOString(),
      // A narrowed run anchored on a baseline-adjudicated full pass inherits
      // that pass's marker: its fullSha still names a commit verified with
      // environment-baseline failures red, and the stamp must keep saying so.
      baseline: adjudicatedPass
        ? {
          base: baselineAdjudicated.base, baseSha: baselineAdjudicated.baseSha,
          baselineFailing: baselineAdjudicated.baselineFailing, flakyPassed: baselineAdjudicated.flakyPassed,
        }
        : (mode !== 'full' && priorStamp && priorStamp.baseline && priorStamp.fullSha === sel.base ? priorStamp.baseline : null),
      // #3129: same carry-forward rule as `baseline` immediately above — a
      // narrowed run anchored on a pre-existing-adjudicated full pass
      // inherits that pass's marker rather than losing it.
      preExisting: preExistingPass
        ? { declared: preExistingAdjudicated.declared, matched: preExistingAdjudicated.matched }
        : (mode !== 'full' && priorStamp && priorStamp.preExisting && priorStamp.fullSha === sel.base ? priorStamp.preExisting : null),
      // #2987: unlike `baseline`/`preExisting` above, this is never carried
      // forward from a prior stamp — it feeds this run's OWN `dirty`
      // computation (composeStamp), and a prior full pass's exempted paths
      // say nothing about whether THIS run's tree is dirty for an unrelated
      // reason. Always freshly computed (or null) for the run being stamped.
      generatedExempt,
      // #4347: the suites whose verdict came from a CI job, by suite name.
      ci: ciResults.length
        ? Object.fromEntries(ciResults.map((r) => [r.name, { runId: r.ci.runId, runUrl: r.ci.runUrl }]))
        : null,
    });
    try { writeStamp(gitDir, stamp); } catch { /* best-effort; next --stamp-status simply reads absent */ }
  }

  // Per-suite pass records (#3002): independent of the single full-set
  // stamp above — written whenever `--stamp-suite` was passed (validated to
  // require `--scope`, so `decl` is always non-null here), regardless of
  // `fullSet`/`--no-stamp`. This is exactly what lets a chunked run earn
  // partial credit: each chunk's own `--cmd` checks that passed get a record
  // of their own, composed later by `--stamp-status` (an explicit --scope, or
  // the discovered default declaration, #4006). Never
  // written against a dirty tree — unless every dirty path is a declared
  // `generated` one (the same exemption the pass stamp applies, so #2987 and
  // #3002 compose) — nor without a resolvable sha/gitDir. A check this run did
  // NOT include is simply left alone (composeSuiteCoverage treats "no record"
  // as "not covered"); a check this run ran and FAILED has its existing record
  // cleared, since a fresh failure at this HEAD is more current information
  // than a stale pass. A moved tree (#3757's treeMoved) writes no record
  // either, same as the stamp. A run that writes nothing says why, in a
  // CAVEAT line, so a chunk never passes silently with no record behind it.
  let suiteStampSkipped = null;
  if (parsed.stampSuite) {
    if (!gitDir || !git.sha) suiteStampSkipped = 'no git checkout or HEAD sha resolved';
    else if (treeMoved) suiteStampSkipped = 'the tree moved during the run';
    else if (git.dirty === null) suiteStampSkipped = 'git status could not be read';
    else if (git.dirty === true && generatedExempt === null) suiteStampSkipped = 'the working tree is dirty outside any declared `generated` path';
    else {
      const updates = {};
      for (const check of results) {
        if (check.skipped) continue;
        updates[check.name] = check.exitCode === 0
          ? {
            sha: git.sha, dirty: false, at: new Date().toISOString(), reportPath: path.resolve(jsonPath),
            ...(generatedExempt !== null ? { generatedExempt } : {}),
          }
          : null;
      }
      try { writeSuiteStamps(gitDir, updates); } catch (err) { suiteStampSkipped = `the record write failed: ${err.message}`; }
    }
  }

  const lines = [];
  if (treeMoved) {
    lines.push(`tree moved during the run (HEAD ${String(startSha).slice(0, 9)} -> ${String(endGit.sha).slice(0, 9)}); no pass stamp written`);
  }
  if (sel) {
    let suiteList = 'none';
    if (sel.suites === '*') suiteList = 'all';
    else if (sel.suites.length) suiteList = sel.suites.join(', ');
    const shortBase = String(resolvedBase).slice(0, 9);
    const sinceClause = `${files.length} changed file(s) since ${shortBase}`;
    // #3017: a missing declaration is now a hard usage error above (never
    // reaches here), so decl is always a real declaration object whenever
    // sel is set — no more "no declaration" branch to render.
    const lead = `Scope: ${sel.mode} — ${sinceClause}`;
    lines.push(`${lead}; suites: ${suiteList}; static: ${sel.static ? 'yes' : 'no'}; unmatched: ${sel.unmatched.length}`);
    if (sel.impact) lines.push(impactLine(sel.impact, impactCtx));
    if (narrowing) lines.push(`merge-narrowed: ${narrowing.excluded.length} merge-identical path(s) excluded (identical to ${narrowing.ref})`);
    if (sel.mode === 'none') {
      // Nit (re-review): an unchanged-HEAD re-run (M6's own scenario) has
      // zero changed files — "bookkeeping-only delta ()" reads as broken
      // rather than "nothing to verify".
      lines.push(files.length
        ? `still-verified: bookkeeping-only delta (${files.join(', ')})`
        : `still-verified: no changes since ${shortBase}`);
    }
    lines.push('');
  }
  for (const a of ciAttempts) {
    if (a.logUnavailable) {
      lines.push(`CI: ${a.suite} — taken from ${a.workflow} / ${a.job} run ${a.runId} on HEAD (${a.conclusion}, ${a.runUrl || `run ${a.runId}`}; its log could not be downloaded — pass --local to reproduce the failure here)`);
      continue;
    }
    if (a.notNeeded) {
      lines.push(`CI: ${a.suite} — not needed per ${a.workflow} / ${a.job} run ${a.runId} on HEAD (${a.conclusion}${a.runUrl ? `, ${a.runUrl}` : ''})`);
      continue;
    }
    lines.push(a.used
      ? `CI: ${a.suite} — taken from ${a.workflow} / ${a.job} run ${a.runId} on HEAD (${a.conclusion}${a.runUrl ? `, ${a.runUrl}` : ''})`
      : `CI: ${a.suite} — ran locally (${describeFallback(a)})`);
  }
  if (ciAttempts.length) lines.push('');
  lines.push('| Check | Status | Duration | CPU | Summary |', '|---|---|---|---|---|');
  for (const check of results) {
    const duration = check.skipped ? '—' : `${(check.durationMs / 1000).toFixed(1)}s`;
    const cpu = cpuCell(check);
    let summary = check.skipped ? '—' : (check.summary || '—');
    // #2026: a `no-parse` retryDecision means extractFailingFiles could not
    // name a file for this failure — the stdout summary surfaces that the
    // whole-suite re-run isolation path applies, so it's visible without
    // opening report.json.
    if (!check.skipped && check.exitCode !== 0 && check.retryDecision && check.retryDecision.reason === 'no-parse') {
      const clause = '(retry: no-parse — whole-suite re-run applies)';
      summary = check.summary ? `${summary} ${clause}` : clause;
    }
    // An adjudicated pass (#3043) renders its failing checks as passes here —
    // the exit code is 0 — while report.json keeps each raw exitCode.
    const adjudicatedFiles = adjudicatedPass && baselineAdjudicated.failingByCheck[check.name];
    const among = (list) => adjudicatedFiles.filter((f) => list.includes(f)).length;
    const status = adjudicatedFiles
      ? `pass (baseline-adjudicated vs ${baselineAdjudicated.baseRef}: ${among(baselineAdjudicated.baselineFailing)} baseline, ${among(baselineAdjudicated.flakyPassed)} flaky)`
      : statusOf(check);
    lines.push(`| ${check.name} | ${status} | ${duration} | ${cpu} | ${summary} |`);
  }
  for (const check of results) {
    if (!check.skipped && check.exitCode !== 0 && check.failingRegion) {
      lines.push('', `### ${check.name} failing region (full log: ${check.logPath})`, check.failingRegion);
    }
  }
  if (testCountRegression) lines.push('', caveatLine(testCountRegression));
  if (suiteStampSkipped) lines.push('', `CAVEAT: --stamp-suite recorded no per-suite pass this run — ${suiteStampSkipped}`);
  // #1837: a tests check whose counts didn't parse (with a count stamp in
  // play) silently disabled the regression comparison before this line
  // existed — make the skip visible instead of a fabricated non-regression.
  for (const check of results) {
    if (check.countsUnparsed) {
      lines.push('', `CAVEAT: tests counts unparsed (family ${check.countsUnparsed.family}) — count-stamp comparison skipped; see ${check.logPath}`);
    }
  }
  for (const line of flakyCaveatLines(results)) lines.push('', line);
  for (const e of flakyEscalation) lines.push('', escalationCaveatLine({ ...e, staged: stagedFlakyFiles.has(e.file) }));
  if (baselineAdjudicated) {
    if (baselineAdjudicated.eligible) {
      const b = baselineAdjudicated;
      lines.push('', `Baseline: adjudicated against ${String(b.baseSha).slice(0, 9)} (merge-base of HEAD and ${b.baseRef}) — ${b.failingFiles.length} failing file(s): ${b.baselineFailing.length} also fail at base, ${b.flakyPassed.length} flaky (passed in isolation), ${b.attributable.length} attributable`);
      // #5150: a back-off from the declared reruns is named, never silent — but only once a phase
      // it governs spawned reruns, so the line never claims what did not happen.
      if (backOffRan(b.concurrency)) {
        lines.push(`Baseline: reruns backed off to one at a time from declared reruns ${b.concurrency.declared} — ${b.concurrency.reason}`);
      }
      // #5150: a moved scratch decides verdicts without a base run; say so before the new/fixed lines.
      if (b.scratch && b.scratch.moved) {
        lines.push('Baseline: the scratch checkout was not at the base commit for some base-side run(s) — those runs are no evidence (scratch.moved)');
      }
      // #3313: new/fixed counts; every eligible adjudication carries them.
      if (b.fixed === null) {
        lines.push(`Baseline: ${b.new.length} new, fixed not computed — ${b.fixedReason}`);
      } else {
        lines.push(`Baseline: ${b.new.length} new, ${b.fixed.length} fixed`);
        for (const file of b.fixed) lines.push(`FIXED: ${file} — fails at base, passes at HEAD`);
      }
      for (const file of b.attributable) {
        // #3063 AC2: a timed-out base/isolated run is no evidence either
        // way — the file stays attributable, but naming the timeout here
        // (rather than a bare file list) says why it has none.
        const note = b.timedOut && b.timedOut.includes(file) ? ' (timed out — a per-file base/isolated run exceeded its bound)' : '';
        lines.push(`ATTRIBUTABLE: ${file}${note}`);
      }
      for (const file of b.flakyPassed) {
        lines.push('', `CAVEAT: baseline-flaky: ${file} — failed in the full run, passed in isolation at HEAD; see ${b.flakyLogs[file]}`);
      }
      // Only a file whose full-run failures went beyond what it reproduced in
      // isolation is worth a caveat — the waived tests are the judgement call.
      for (const [file, { log, waived }] of Object.entries(b.baselineIsolated || {})) {
        if (waived.length === 0) continue;
        lines.push('', `CAVEAT: baseline-in-isolation: ${file} — in isolation at HEAD it failed only tests that also fail at base; passed there, waived from the full run: ${waived.join(', ')}; see ${log}`);
      }
    } else {
      lines.push('', `Baseline: not adjudicated — ${baselineAdjudicated.reason}`);
    }
  }
  // #3129: rendered only when the declared preExisting allowlist actually
  // ran (gated above on decl.preExisting.length && !rawPass && !adjudicatedPass).
  if (preExistingAdjudicated) {
    if (preExistingAdjudicated.matched) {
      lines.push('', `Pre-existing: adjudicated — ${preExistingAdjudicated.matched.length} failing file(s) covered by the declared preExisting allowlist: ${preExistingAdjudicated.matched.join(', ')}`);
    } else {
      lines.push('', `Pre-existing: not adjudicated — ${preExistingAdjudicated.reason}`);
    }
    // #3313: new/fixed counts; absent on a refusal shape (no `new` key).
    if (Array.isArray(preExistingAdjudicated.new)) {
      const n = preExistingAdjudicated.new.length;
      if (preExistingAdjudicated.fixed === null) {
        lines.push(`Pre-existing: ${n} new, fixed not computed — ${preExistingAdjudicated.fixedReason}`);
      } else {
        lines.push(`Pre-existing: ${n} new, ${preExistingAdjudicated.fixed.length} fixed`);
        for (const file of preExistingAdjudicated.fixed) {
          lines.push(`FIXED: ${file} — allowlisted but did not fail this run; if its failure is not environment-specific, consider removing its entry`);
        }
      }
    }
  }
  if (preExistingUnused) {
    lines.push('', `Pre-existing: none of the ${preExistingUnused.declared.length} declared preExisting entries was needed in this run: ${preExistingUnused.declared.join(', ')}`);
  }
  // #6860: the gate's weights-table row and the lane's two notices. A nested gate writes no row and prints none.
  if (!nestedRun) {
    const spans = [...checkSpans.values()];
    if (spans.length) {
      writeGateRow({
        cwd: runCwd, name: gateName, checks: ranChecks, wallMs: Math.max(...spans.map((s) => s.endMs)) - Math.min(...spans.map((s) => s.startMs)),
        exitCode: effectivePass ? 0 : 1, takesLaneItself: limitSet, mode: laneRunMode, env: process.env,
      });
    }
    const repositoryKey = laneRepo ? laneRepo.key : null;
    const notices = [firstHoldNotice({ repositoryKey, mode: laneRunMode, limitSet, env: process.env })];
    // Each failed tests-family check in turn, until one was overlapped: the first may not have been.
    for (const c of ranChecks) {
      if (!(c.name === 'tests' || (decl && decl.suites.includes(c.name))) || !checkSpans.has(c.name) || c.exitCode === 0) continue;
      const span = checkSpans.get(c.name);
      const text = collisionNotice({
        repositoryKey, worktree: laneRepo ? laneRepo.worktree : null, startMs: span.startMs, endMs: span.endMs, mode: laneRunMode, limitSet, env: process.env,
      });
      if (text) { notices.push(text); break; }
    }
    for (const text of notices) if (text) lines.push('', text);
  }
  lines.push('', `report: ${jsonPath}`);
  process.stdout.write(`${lines.join('\n')}\n`);
  process.exitCode = effectivePass ? 0 : 1;
}

main().catch((err) => {
  // #5119: a lock dir the suite slot cannot use is an infrastructure failure
  // before the checks run, so it takes the usage/infrastructure exit (2),
  // never the failed-check exit.
  if (err instanceof SlotUnavailableError) {
    process.stderr.write(`verify.js: ${err.message}\n`); // the message already names "suite slot unavailable — …"
    process.exitCode = 2;
    return;
  }
  process.stderr.write(`verify.js: ${String((err && err.stack) || err)}\n`);
  process.exitCode = 1;
});
