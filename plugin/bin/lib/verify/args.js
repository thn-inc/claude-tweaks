// plugin/bin/lib/verify/args.js — argv parsing for bin/verify.js (#892).
// Pure: no fs, no process access; the CLI entry owns stderr/exit codes.
'use strict';

class UsageError extends Error {}

const USAGE =
  'usage: verify.js --cmd <name>=<command> [--cmd <name>=<command> ...] '
  + '[--cmd-env <name>=<KEY=VALUE> ...] [--cmd-timeout <name>=<ms> ...] [--json <path>] '
  + '[--log-dir <dir>] [--count-stamp <path>] [--no-stamp] [--git-dir <dir>] [--run <dir>] '
  + '[--cwd <dir>] [--default-suite-slots <n>] '
  + '[--baseline <ref> --baseline-cmd <name>=<template-with-{file}> ... [--baseline-timeout <name>=<ms> ...] [--no-baseline-fixed]] '
  + '[--scope <path> [--base <ref>] [--integration-branch <name>]] [--stamp-suite] [--local] '
  + '| verify.js --stamp-status [--git-dir <dir>] [--scope <path>] '
  + '| verify.js --changed-files [--base <ref>] [--integration-branch <name>] [--ignore-stamp]\n'
  // #2341: exactly one --cmd name ("types", alongside "lint") gets the
  // fail-fast-before-tests tier — a monorepo with N independent typecheck
  // commands should either combine them into one compound
  // --cmd types="a && b && c", or give each its own verify.js invocation,
  // rather than naming them types-a/types-b/types-c (those run in the
  // "any other name" tier, serially after tests, and get skipped whenever
  // tests fails for an unrelated reason).
  + '\nnote: only one --cmd name, "types", joins the reserved fail-fast-before-tests tier '
  + '(alongside "lint"); a monorepo with several independent typecheck commands should '
  + 'combine them (--cmd types="tsc -p a && tsc -p b") or run each through its own '
  + 'verify.js invocation — a differently-named check (types-a, types-b, …) runs in the '
  + '"any other name" tier, serially after tests, and is skipped on an unrelated tests failure.'
  + '\nnote: a relative --scope path resolves against the checkout root (--cwd when given, '
  + 'else this process\'s own git toplevel) — never against process.cwd() alone (#3017). A '
  + '--scope path that still does not exist after that resolution is a usage error (exit 2), '
  + 'not a silent full-run fallback.'
  + '\nnote: under --scope, --baseline-cmd is optional and may name a declared suite — each '
  + 'declared suite falls back to the declaration\'s retry.{suite} template (#3511).'
  + '\nnote: --cwd must stay inside the checkout verify.js runs from (a subdirectory, e.g. a monorepo package); a --cwd in another repository or worktree is a usage error (exit 2), since the pass stamp and report always belong to the invoking checkout (#3799).'
  + '\nnote: --local runs every selected suite on this machine and never consults a declared ci source; under a declaration with localRuns "on-request" a CI-declared suite runs here only with it, a --scope run CI cannot answer exits 3 (no verdict yet, never a test failure), under any declaration a --scope run whose HEAD GitHub does not know (head-not-pushed) exits 3 too (#5800), and a run naming a CI-declared suite with neither --scope nor --local exits 2 (#5369).';

// #5369: exit code for "no verdict yet" — a --scope run whose CI-declared suite
// CI cannot answer, or (any declaration, #5800) whose HEAD GitHub does not know
// (head-not-pushed). Never a test failure (1) and never a usage error (2).
const EXIT_NO_VERDICT = 3;

const VALUE_FLAGS = new Set(['--cmd', '--cmd-env', '--cmd-timeout', '--json', '--log-dir', '--count-stamp', '--git-dir', '--scope', '--base', '--integration-branch', '--run', '--cwd', '--baseline', '--baseline-cmd', '--baseline-timeout', '--default-suite-slots']);

// --cmd-env (#2779): <check-name>=<KEY=VALUE>, repeatable. Split on the first
// two `=` only, so VALUE keeps any later `=` intact.
function parseCmdEnv(value) {
  const eq = value.indexOf('=');
  if (eq <= 0) throw new UsageError(`--cmd-env value must be <check-name>=<KEY=VALUE>, got: ${value}`);
  const name = value.slice(0, eq);
  const pair = value.slice(eq + 1);
  const pairEq = pair.indexOf('=');
  if (pairEq === -1) throw new UsageError(`--cmd-env ${name} must carry KEY=VALUE, got: ${pair}`);
  const key = pair.slice(0, pairEq);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
    throw new UsageError(`--cmd-env ${name} variable name must match [A-Za-z_][A-Za-z0-9_]*, got: ${key}`);
  }
  return { name, key, value: pair.slice(pairEq + 1) };
}

// --cmd-timeout (#3063): <check-name>=<ms>, repeatable (one per check). Split
// on the first `=` only, so a future non-numeric suffix can't hide a typo.
function parseCmdTimeout(value) {
  const eq = value.indexOf('=');
  if (eq <= 0) throw new UsageError(`--cmd-timeout value must be <check-name>=<ms>, got: ${value}`);
  const name = value.slice(0, eq);
  const msText = value.slice(eq + 1);
  if (!/^[1-9][0-9]*$/.test(msText)) {
    throw new UsageError(`--cmd-timeout ${name} must be a positive integer millisecond value, got: ${msText}`);
  }
  return { name, ms: Number(msText) };
}

// --baseline-timeout (#5685): same shape and messages as --cmd-timeout; bounds
// only the per-file base, isolated and retry runs of a --baseline adjudication.
function parseBaselineTimeout(value) {
  const eq = value.indexOf('=');
  if (eq <= 0) throw new UsageError(`--baseline-timeout value must be <check-name>=<ms>, got: ${value}`);
  const name = value.slice(0, eq);
  const msText = value.slice(eq + 1);
  if (!/^[1-9][0-9]*$/.test(msText)) {
    throw new UsageError(`--baseline-timeout ${name} must be a positive integer millisecond value, got: ${msText}`);
  }
  return { name, ms: Number(msText) };
}

// #2806: parseArgs covers four distinct CLI modes (a normal check run,
// --stamp-status, --changed-files, and --scope's sub-variant of the check
// run) that used to share one function with roughly ten interleaved
// cross-mode incompatibility checks. It is now a shared tokenizer (below)
// feeding three per-mode validate functions — each mode's own rules live
// together, and a mode's validator never inspects another mode's flags
// except to reject them. `parseArgs` itself only resolves which mode applies
// and dispatches.

// Shared flag-tokenizing loop: splits argv into typed buckets, with
// per-flag validation (malformed values, duplicate --cmd names, unknown
// flags). No cross-flag or cross-mode validation happens here — that is
// each mode's own job below. argv = process.argv.slice(2).
function tokenize(argv) {
  const cmds = [];
  const cmdEnvs = [];
  const cmdTimeouts = [];
  let json = null;
  let logDir = null;
  let countStamp = null;
  let gitDir = null;
  let stampStatus = false;
  let noStamp = false;
  let noBaselineFixed = false;
  let scope = null;
  let base = null;
  let integrationBranch = null;
  let changedFiles = false;
  let ignoreStamp = false;
  let stampSuite = false;
  let local = false;
  let run = null;
  let cwd = null;
  let baseline = null;
  let defaultSuiteSlots = null;
  const baselineCmds = [];
  const baselineTimeouts = [];
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--stamp-status') { stampStatus = true; continue; }
    if (flag === '--no-stamp') { noStamp = true; continue; }
    if (flag === '--no-baseline-fixed') { noBaselineFixed = true; continue; }
    if (flag === '--changed-files') { changedFiles = true; continue; }
    if (flag === '--ignore-stamp') { ignoreStamp = true; continue; }
    if (flag === '--stamp-suite') { stampSuite = true; continue; }
    if (flag === '--local') { local = true; continue; }
    if (VALUE_FLAGS.has(flag)) {
      const value = argv[i + 1];
      i++;
      if (value === undefined) throw new UsageError(`${flag} requires a value`);
      if (flag === '--json') { json = value; continue; }
      if (flag === '--log-dir') { logDir = value; continue; }
      if (flag === '--count-stamp') { countStamp = value; continue; }
      if (flag === '--git-dir') { gitDir = value; continue; }
      if (flag === '--scope') { scope = value; continue; }
      if (flag === '--base') { base = value; continue; }
      if (flag === '--integration-branch') { integrationBranch = value; continue; }
      if (flag === '--run') { run = value; continue; }
      if (flag === '--cwd') { cwd = value; continue; }
      if (flag === '--baseline') {
        // An unset shell variable would otherwise switch adjudication off without a word.
        if (value === '') throw new UsageError('--baseline needs a ref, got an empty value');
        baseline = value;
        continue;
      }
      if (flag === '--baseline-cmd') {
        // #3043: split on the first `=` only, so the template keeps later `=` intact.
        const eq = value.indexOf('=');
        if (eq <= 0) throw new UsageError(`--baseline-cmd value must be <name>=<template-with-{file}>, got: ${value}`);
        baselineCmds.push({ name: value.slice(0, eq), template: value.slice(eq + 1) });
        continue;
      }
      if (flag === '--cmd-env') { cmdEnvs.push(parseCmdEnv(value)); continue; }
      if (flag === '--cmd-timeout') { cmdTimeouts.push(parseCmdTimeout(value)); continue; }
      if (flag === '--baseline-timeout') { baselineTimeouts.push(parseBaselineTimeout(value)); continue; }
      if (flag === '--default-suite-slots') {
        // #5119: the project-wide slot count when verify-scope.json declares none.
        if (!/^[1-9]\d*$/.test(value)) throw new UsageError(`--default-suite-slots must be a positive integer, got: ${value}`);
        defaultSuiteSlots = Number(value);
        continue;
      }
      const eq = value.indexOf('=');
      if (eq === -1) throw new UsageError(`--cmd value must be <name>=<command>, got: ${value}`);
      if (eq === 0) throw new UsageError(`--cmd value has an empty name: ${value}`);
      const name = value.slice(0, eq);
      if (!/^[A-Za-z0-9_-]+$/.test(name)) {
        throw new UsageError(`--cmd name must match [A-Za-z0-9_-]+, got: ${name}`);
      }
      const command = value.slice(eq + 1);
      if (command === '') throw new UsageError(`--cmd ${name} has an empty command`);
      if (cmds.some((c) => c.name === name)) throw new UsageError(`duplicate --cmd name: ${name}`);
      cmds.push({ name, command });
      continue;
    }
    throw new UsageError(`unknown flag: ${flag}`);
  }
  return {
    cmds, cmdEnvs, cmdTimeouts, json, logDir, countStamp, gitDir, stampStatus, noStamp, scope, base, integrationBranch,
    changedFiles, ignoreStamp, stampSuite, local, run, cwd, baseline, baselineCmds, baselineTimeouts, noBaselineFixed, defaultSuiteSlots,
  };
}

// Attaches each --cmd-env/--cmd-timeout onto its --cmd, in every mode and
// before any mode-specific check: when argv carries several errors, the
// first one thrown is the one the CLI prints, so this keeps the pre-split
// order — env duplicate, env undeclared, timeout duplicate, timeout
// undeclared — rather than letting each mode reorder it (#2806 review).
function attachCmdEnvAndTimeout(raw) {
  const declared = () => raw.cmds.map((c) => c.name).join(', ') || 'none';
  // #2779: resolved after tokenizing so --cmd-env may precede its --cmd. A
  // check carries an `env` key only when a --cmd-env named it — a --cmd-only
  // invocation parses to exactly the shape it did before the flag existed.
  // Object.fromEntries defines own properties, so a variable literally named
  // __proto__ stays data rather than touching the prototype.
  // #3022: the duplicate-variable check runs over every distinct --cmd-env
  // name, not just ones with a matching --cmd — a declared-only suite (no
  // --cmd, map-form --scope) can carry duplicate --cmd-env variables too.
  for (const name of new Set(raw.cmdEnvs.map((e) => e.name))) {
    const mine = raw.cmdEnvs.filter((e) => e.name === name);
    const keys = mine.map((e) => e.key);
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup !== undefined) throw new UsageError(`duplicate --cmd-env variable for ${name}: ${dup}`);
    const c = raw.cmds.find((cc) => cc.name === name);
    if (c) c.env = Object.fromEntries(mine.map((e) => [e.key, e.value]));
  }
  // #3022: a --cmd-env naming neither a --cmd nor a declared suite is still
  // a mistake, but this parser has no fs access to read the declaration —
  // under --scope it only rules out the --cmd side here; verify.js's own
  // scope-aware check (once the declaration is read) rules out the rest and
  // raises the same "names no check" message for a name that is genuinely
  // neither declared nor passed.
  const undeclaredEnv = raw.cmdEnvs.find((e) => !raw.cmds.some((c) => c.name === e.name));
  if (undeclaredEnv && !raw.scope) {
    throw new UsageError(`--cmd-env "${undeclaredEnv.name}" names no declared --cmd (declared: ${declared()})`);
  }
  // #3063: resolved the same way as --cmd-env above, but scalar per check —
  // a check carries a `timeout` key only when a --cmd-timeout named it.
  for (const c of raw.cmds) {
    const mine = raw.cmdTimeouts.filter((t) => t.name === c.name);
    if (mine.length === 0) continue;
    if (mine.length > 1) throw new UsageError(`duplicate --cmd-timeout for ${c.name}`);
    c.timeout = mine[0].ms;
  }
  const undeclaredTimeout = raw.cmdTimeouts.find((t) => !raw.cmds.some((c) => c.name === t.name));
  if (undeclaredTimeout) {
    throw new UsageError(`--cmd-timeout "${undeclaredTimeout.name}" names no declared --cmd (declared: ${declared()})`);
  }
}

// cmdTimeouts is an intermediate tokenizer bucket only — by the time a mode
// validator returns, its contents are either attached onto the matching
// `cmds` entry (as `.timeout`) or have already thrown, so the public result
// never carries it as a top-level key. cmdEnvs is the one exception (#3022).
function toResult(raw) {
  const {
    cmds, json, logDir, countStamp, gitDir, stampStatus, noStamp, scope, base, integrationBranch, changedFiles,
    ignoreStamp, stampSuite, run, cwd, baseline, baselineCmds, baselineTimeouts, cmdEnvs, noBaselineFixed, defaultSuiteSlots,
  } = raw;
  return {
    cmds, json, logDir, countStamp, gitDir, stampStatus, noStamp, scope, base, integrationBranch, changedFiles,
    ignoreStamp, stampSuite, run, cwd, baseline, baselineCmds, noBaselineFixed, defaultSuiteSlots,
    // #5685: present only when passed, so a run without it parses to the shape it always did.
    ...(baselineTimeouts.length ? { baselineTimeouts } : {}),
    // #5369: present only when passed, so a run without it parses to the shape it always did.
    ...(raw.local ? { local: true } : {}),
    // #3022: every --cmd-env entry, matched or not — verify.js's own
    // --scope block uses the unmatched ones to bind env vars onto a
    // declared-only suite (no --cmd) once it has read the declaration.
    // Entries already attached to a `cmds[].env` above are included too;
    // callers that only need the unmatched ones filter by cmds name.
    cmdEnvs,
  };
}

const BASELINE_MODE_CONFLICT = '--baseline/--baseline-cmd apply to a check run — not to --stamp-status or --changed-files';
const RUN_MODE_CONFLICT = '--run applies to a check run — not to --stamp-status or --changed-files';
const CWD_MODE_CONFLICT = '--cwd applies to a check run — not to --stamp-status or --changed-files';
// #3048: --ignore-stamp skips the stamp-driven narrowing, which only --changed-files has.
const IGNORE_STAMP_MODE_CONFLICT = '--ignore-stamp applies only to --changed-files';
// #3002: --stamp-suite only ever means anything alongside a check run's own
// --scope (it writes per-suite records for THIS run's checks against the
// declared list) — the two read-only modes reject it, same posture as
// --ignore-stamp above.
const STAMP_SUITE_MODE_CONFLICT = '--stamp-suite applies only to a check run, alongside --scope';
// #5119: the suite slot is held only by a check run that runs local checks.
const DEFAULT_SUITE_SLOTS_MODE_CONFLICT = '--default-suite-slots applies to a check run — not to --stamp-status or --changed-files';

// #5369: --local picks where a check run's suites execute; the read-only modes run none.
const LOCAL_MODE_CONFLICT = '--local applies to a check run — not to --stamp-status or --changed-files';

function hasBaselineFlags(raw) {
  return raw.baseline !== null || raw.baselineCmds.length > 0 || raw.baselineTimeouts.length > 0 || raw.noBaselineFixed;
}

// --stamp-status (#1921): a read-only mode needing no --cmd at all. Every
// run-scoped flag is a usage error here, not a silently ignored one.
// #3002: --scope is the one exception (new) — it names the declaration
// --stamp-status composes the per-suite `verifiedHead` verdict against;
// --base/--integration-branch still mean nothing here (they only ever
// affect which commit a diff is measured from, and composing per-suite
// coverage needs only the declared check list, never a diff).
function validateStampStatus(raw) {
  attachCmdEnvAndTimeout(raw);
  // #3043: checked first so a read-only mode carrying a baseline flag gets
  // this message, not the generic --cmd one below.
  if (hasBaselineFlags(raw)) throw new UsageError(BASELINE_MODE_CONFLICT);
  if (raw.cmds.length) throw new UsageError('--stamp-status takes no --cmd');
  // L12 (review, #1922): --base/--integration-branch only mean anything
  // alongside --scope in the check-run mode; --stamp-status never consults
  // either, --scope or not.
  if (raw.base !== null || raw.integrationBranch !== null) {
    throw new UsageError('--stamp-status takes no --base/--integration-branch');
  }
  if (raw.run !== null) throw new UsageError(RUN_MODE_CONFLICT);
  if (raw.cwd !== null) throw new UsageError(CWD_MODE_CONFLICT);
  if (raw.ignoreStamp) throw new UsageError(IGNORE_STAMP_MODE_CONFLICT);
  if (raw.stampSuite) throw new UsageError(STAMP_SUITE_MODE_CONFLICT);
  if (raw.defaultSuiteSlots !== null) throw new UsageError(DEFAULT_SUITE_SLOTS_MODE_CONFLICT);
  if (raw.local) throw new UsageError(LOCAL_MODE_CONFLICT);
  return toResult(raw);
}

// --changed-files (#1923): a read-only mode needing no --cmd/--scope, but
// (unlike --stamp-status) --base/--integration-branch are meaningful here.
function validateChangedFiles(raw) {
  attachCmdEnvAndTimeout(raw);
  if (hasBaselineFlags(raw)) throw new UsageError(BASELINE_MODE_CONFLICT);
  if (raw.cmds.length) throw new UsageError('--changed-files takes no --cmd');
  if (raw.scope !== null) throw new UsageError('--changed-files takes no --scope');
  if (raw.gitDir !== null) throw new UsageError('--changed-files takes no --git-dir');
  if (raw.run !== null) throw new UsageError(RUN_MODE_CONFLICT);
  if (raw.cwd !== null) throw new UsageError(CWD_MODE_CONFLICT);
  if (raw.stampSuite) throw new UsageError(STAMP_SUITE_MODE_CONFLICT);
  if (raw.defaultSuiteSlots !== null) throw new UsageError(DEFAULT_SUITE_SLOTS_MODE_CONFLICT);
  if (raw.local) throw new UsageError(LOCAL_MODE_CONFLICT);
  return toResult(raw);
}

// --stamp-status and --changed-files together: always an error, but a more
// specific conflict either mode alone would report still wins over "separate
// modes" — the pre-split order (#2806 review).
function rejectBothReadOnlyModes(raw) {
  attachCmdEnvAndTimeout(raw);
  if (hasBaselineFlags(raw)) throw new UsageError(BASELINE_MODE_CONFLICT);
  if (raw.cmds.length) throw new UsageError('--stamp-status takes no --cmd');
  if (raw.scope !== null) throw new UsageError('--changed-files takes no --scope');
  if (raw.gitDir !== null) throw new UsageError('--changed-files takes no --git-dir');
  throw new UsageError('--changed-files and --stamp-status are separate modes');
}

// The default mode: one or more --cmd checks, plus --cmd-env/--cmd-timeout/
// --baseline/--scope — none of which mean anything in the two read-only
// modes above, so they're validated only here.
function validateCheckRun(raw) {
  // #3048: first, so a no---cmd invocation carrying the flag reports this, not the --cmd floor.
  if (raw.ignoreStamp) throw new UsageError(IGNORE_STAMP_MODE_CONFLICT);
  // #3022: a --scope declaration can supply every check's command itself
  // (map-form checks.tests, plus checks.types/checks.lint) — verify.js's own
  // H2 check, once the declaration is read, is what actually enforces that
  // every selection-required name has a command from one source or the
  // other; this parser has no fs access and cannot read the declaration to
  // know whether it does, so it only relaxes the blanket "give me at least
  // one" floor, never replaces H2's real check.
  if (raw.cmds.length === 0 && !raw.scope) throw new UsageError('at least one --cmd <name>=<command> is required');
  attachCmdEnvAndTimeout(raw);
  // #3511: under --scope the retry template can come from the declaration, so
  // "at least one --baseline-cmd" is verify.js's scope block's check, not ours.
  if (raw.baseline !== null && raw.baselineCmds.length === 0 && !raw.scope) throw new UsageError('--baseline requires at least one --baseline-cmd');
  if (raw.baseline === null && raw.baselineCmds.length) throw new UsageError('--baseline-cmd requires --baseline');
  if (raw.baseline === null && raw.noBaselineFixed) throw new UsageError('--no-baseline-fixed requires --baseline');
  if (raw.baseline === null && raw.baselineTimeouts.length) throw new UsageError('--baseline-timeout requires --baseline');
  const seenBaselineTimeouts = new Set();
  for (const t of raw.baselineTimeouts) {
    if (seenBaselineTimeouts.has(t.name)) throw new UsageError(`duplicate --baseline-timeout for ${t.name}`);
    seenBaselineTimeouts.add(t.name);
    if (!raw.cmds.some((c) => c.name === t.name)) {
      throw new UsageError(`--baseline-timeout "${t.name}" names no declared --cmd (declared: ${raw.cmds.map((c) => c.name).join(', ') || 'none'})`);
    }
  }
  const seenBaselineNames = new Set();
  for (const b of raw.baselineCmds) {
    // #3511: under --scope a suite may be declared only in the declaration, which
    // this fs-free parser cannot read — verify.js's scope block checks the name.
    if (!raw.scope && !raw.cmds.some((c) => c.name === b.name)) {
      throw new UsageError(`--baseline-cmd "${b.name}" names no declared --cmd (declared: ${raw.cmds.map((c) => c.name).join(', ') || 'none'})`);
    }
    if (!b.template.includes('{file}')) throw new UsageError(`--baseline-cmd ${b.name} template must contain {file}, got: ${b.template}`);
    if (seenBaselineNames.has(b.name)) throw new UsageError(`duplicate --baseline-cmd name: ${b.name}`);
    seenBaselineNames.add(b.name);
  }
  // --base/--integration-branch only mean anything alongside --scope in this
  // mode (--changed-files has its own, unconditional, allowance for both).
  if (!raw.scope && (raw.base !== null || raw.integrationBranch !== null)) {
    throw new UsageError('--base and --integration-branch require --scope or --changed-files');
  }
  // #3002: --stamp-suite with no declaration has no declared check list to
  // record progress against — refuse with a clear message rather than write
  // records nothing will ever compose (Gotchas: "per-suite mode should
  // refuse there with a clear message rather than guess").
  if (raw.stampSuite && !raw.scope) throw new UsageError('--stamp-suite requires --scope');
  // A chunk runs exactly its own --cmd checks (verify.js skips the #3022
  // declared-command selection under --stamp-suite), so the --scope
  // relaxation of the --cmd floor above does not apply to it.
  if (raw.stampSuite && raw.cmds.length === 0) throw new UsageError('--stamp-suite requires at least one --cmd (the checks this chunk runs)');
  // Per-suite records key on the invoking cwd's own HEAD, so an explicit
  // --git-dir (logs and count stamp elsewhere) would write nothing at all.
  if (raw.stampSuite && raw.gitDir) throw new UsageError('--stamp-suite cannot be combined with --git-dir (per-suite records are written only to this checkout\'s own git dir)');
  // A chunk is a partial --cmd set by construction, and --stamp-suite skips the
  // every-selected-check guard --scope otherwise applies — without --no-stamp,
  // one passing chunk would write the single `scope: full` pass stamp.
  if (raw.stampSuite && !raw.noStamp) throw new UsageError('--stamp-suite requires --no-stamp (a chunk is a partial set and must never write the full pass stamp)');
  return toResult(raw);
}

// argv = process.argv.slice(2). Throws UsageError on any malformed input —
// the CLI prints message + USAGE to stderr and exits non-zero (AC6).
// Resolves which of the three modes applies, then dispatches entirely to
// that mode's own validator — see the #2806 note above tokenize().
function parseArgs(argv) {
  const raw = tokenize(argv);
  if (raw.stampStatus && raw.changedFiles) rejectBothReadOnlyModes(raw);
  if (raw.stampStatus) return validateStampStatus(raw);
  if (raw.changedFiles) return validateChangedFiles(raw);
  return validateCheckRun(raw);
}

module.exports = { parseArgs, UsageError, USAGE, EXIT_NO_VERDICT };
