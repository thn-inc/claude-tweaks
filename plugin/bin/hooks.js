#!/usr/bin/env node
// bin/hooks.js — single dispatcher for all claude-tweaks hook registrations.
// Cardinal invariant, scoped to harness-dispatched hook events: never break a
// session. Every such path — including a PreToolUse deny — exits 0; no hook
// module ever sets a non-zero `exit`. A deny is communicated entirely via
// `hookSpecificOutput.permissionDecision: 'deny'` in the stdout JSON (see
// pre-tool-use.js's own header comment for why: exit 2 is a cruder,
// stderr-only mechanism that would silently drop the custom
// permissionDecisionReason). This corrects an earlier version of this
// comment ("the only deliberate non-zero exit is the pre-tool-use deny")
// that never actually matched pre-tool-use.js's real behavior. The directly
// invoked CLI verbs below (record-worktree, resolve-run-dir, close-run, …)
// are a separate contract and may exit non-zero on malformed or rejected
// input. A VERBS command's unexpected exception exits 1 with
// `claude-tweaks: {verb}: {message}` on stderr (#4932), while EVENTS keep exit
// 0 through the entry catch.
'use strict';
// #3074: Bash prefilter fast path. hooks.json registers ONE unconditional
// Bash handler per tool-use event, so every Bash call spawns this process —
// decide whether it is worth anything BEFORE the heavy requires below run.
// Only this process's own entry (require.main) takes the fast path — a test
// require()ing this file for USAGE/main never does.
// Never-break-a-session: only the require() can throw, and it runs before any
// stdin read, so a failure leaves EARLY = null and realDeps.stdin() reads stdin itself.
// earlyGate never throws and always returns the stdin it read as `raw` (`''`
// on a read failure); realDeps.stdin() returns that rather than re-reading a drained stdin.
// process.exit(0) on the skip path is safe for the same reason this file is
// allowlisted in tests/bin-lib/exit-code-conformance.test.js: nothing is
// pending on stdout to truncate. That test reads a file's LAST require.main
// guard as its entry point, so this earlier guard is never mistaken for it.
let EARLY = null;
if (require.main === module) {
  try {
    EARLY = require('./lib/hooks/bash-prefilter').earlyGate(process.argv[2], undefined, { env: process.env });
  } catch { EARLY = null; }
  if (EARLY && EARLY.skip) {
    // #4028: a skip may carry the guard normalizer's updatedInput. writeSync is
    // synchronous, so the exit below cannot truncate it; a failed write is
    // swallowed, leaving the plain silent skip.
    if (EARLY.json) {
      try { require('fs').writeSync(1, JSON.stringify(EARLY.json)); } catch { /* never breaks a session */ }
    }
    // #6858: the machine lane's one call for this process. Owner rule: the skip path calls the lane
    // only because the full path (pre-tool-use.js, post-tool-use*.js) will not run in this process, so
    // exactly one of the two makes the call. Lane modules load only once the mode is known to be on;
    // deps are {} so startWatcher uses its own default spawn (detached, unref'd, stdio ignored: it
    // outlives the exit below). A fault anywhere ends quietly.
    try {
      const event = process.argv[2];
      if (event === 'pre-tool-use' || event === 'post-tool-use' || event === 'post-tool-use-failure') {
        const input = JSON.parse(EARLY.raw);
        if (input && input.tool_name === 'Bash') {
          const os = require('os');
          const { laneHome } = require('./lib/lane/paths');
          const { effectiveMode } = require('./lib/lane/mode');
          const read = effectiveMode({ home: laneHome(process.env, os.homedir()), env: process.env, platform: process.platform });
          const { mode } = read;
          if (mode !== 'off') {
            const lane = require('./lib/hooks/lane');
            const ctx = { input, cwd: input.cwd || process.cwd(), env: process.env, homeDir: os.homedir };
            if (event === 'pre-tool-use') {
              const updated = EARLY.json && EARLY.json.hookSpecificOutput && EARLY.json.hookSpecificOutput.updatedInput;
              lane.beforeCall({ ...ctx, finalCommand: (updated && updated.command) ?? (input.tool_input && input.tool_input.command) }, { mode: read });
            } else {
              lane.afterCall(ctx, { mode: read });
            }
          }
        }
      }
    } catch { /* a lane fault never breaks a session */ }
    process.exit(0);
  }
}
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const ctxLib = require('./lib/hooks/context');
const siblingSessions = require('./lib/hooks/sibling-sessions');
const specStatusLib = require('./lib/flow/manifest');
const resumeFreshness = require('./lib/hooks/resume-freshness');
const stagedInventory = require('./lib/hooks/staged-inventory');
const sessionResidue = require('./lib/hooks/session-residue');
const wtDetect = require('./lib/hooks/worktree-detect');
const { isPathContained } = require('./lib/shared-primitives');
const { resolveAgainst } = require('./lib/health-core/io');
const { closeRunState } = require('./lib/hooks/close-run-state');
const { teardownRun } = require('./lib/hooks/teardown-run');
const { deriveBranch, repoRootOf } = require('./lib/hooks/run-integrity');

const EVENTS = ['session-start', 'session-end', 'pre-compact', 'pre-tool-use', 'post-tool-use', 'post-tool-use-failure', 'permission-denied', 'subagent-stop', 'user-prompt-submit'];

// The write-only, janitorial half of reconcile/index.js's ALL_CHECKS — run
// by the `reconcile-background` subcommand below, off session-start.js's hot
// path (#820, D8). Exported (alongside session-start.js's own FAST_CHECKS
// export) so a test can assert the two lists partition ALL_CHECKS exactly —
// no overlap, nothing silently dropped when a check is added to one list and
// not the other.
const BACKGROUND_CHECKS = ['release', 'post-merge', 'archive', 'archive-branches', 'remote-prune', 'ledger-residue', 'plan-refs', 'reap'];

// The janitorial checks an UNSCOPED `reconcile` CLI call hands to the detached
// background pass instead of running inline (#4032) — the four whose cost
// (an all-refs fetch, per-branch PR lookups, residue-ledger scans, plan-ref
// listing and GraphQL batches) dominated the CLI's wall time. A subset of
// BACKGROUND_CHECKS; an explicit `--checks` call is never deferred.
const CLI_DEFERRED_CHECKS = ['archive-branches', 'remote-prune', 'ledger-residue', 'plan-refs'];

// String-literal per-event requires — not a computed `require('./lib/hooks/' +
// event)` — so every `bin/lib/hooks/*.js` module resolves statically inside
// `plugin/` (payload-boundary test #419, assertion (b): a dynamic require() is
// itself a failure, not an accepted blind spot). `event` is already gated to
// one of `EVENTS` by this function's one call site before it's ever reached
// here, so the lookup table's keys are exactly — and only — that fixed set.
const EVENT_MODULES = {
  'session-start': () => require('./lib/hooks/session-start'),
  'session-end': () => require('./lib/hooks/session-end'),
  'pre-compact': () => require('./lib/hooks/pre-compact'),
  'pre-tool-use': () => require('./lib/hooks/pre-tool-use'),
  'post-tool-use': () => require('./lib/hooks/post-tool-use'),
  'post-tool-use-failure': () => require('./lib/hooks/post-tool-use-failure'),
  'permission-denied': () => require('./lib/hooks/permission-denied'),
  'subagent-stop': () => require('./lib/hooks/subagent-stop'),
  'user-prompt-submit': () => require('./lib/hooks/user-prompt-submit'),
};

function loadModule(event) {
  const load = EVENT_MODULES[event];
  if (!load) return null;
  try { return load(); } catch { return null; }
}

// Matches lib/hooks/pre-tool-use.js's pluginRoot() convention (also used
// inline in session-start.js): resolve the real path when a session has it,
// otherwise fall back to the unexpanded env-var literal so the printed
// command text is still copy-pasteable in whatever shell reads it.
function pluginRoot(env) {
  return env.CLAUDE_PLUGIN_ROOT || '${CLAUDE_PLUGIN_ROOT}';
}

// #1143: the one verb table. Each key is a dispatch key — the `hooks.js <verb>`
// argv token — and each entry carries that verb's usage line and its `run(argv, deps)`
// handler (the `run{Verb}` functions below, one per verb; see docs/plugin-structure.md's
// hooks.js line). One table feeds the unknown-flag guard in run() below, which also
// intercepts `--help`/`-h` (membership: a verb absent from here gets no guard, by design —
// the EVENTS names are invoked by the harness via stdin JSON, never probed with a `--help`
// flag, and never fell through to the implicit-run-dir-guess hazard #1143
// closed), the derived `USAGE` map, dispatch, and the usage listing an unknown
// or missing verb prints. record-pr's and spec-status's own internal "usage:"
// error strings (printed on malformed non-help args) reuse these same usage
// lines rather than a second, driftable copy of the same text.
const VERBS = {
  'record-worktree': { usage: 'record-worktree --run <dir> <worktree-path> [--dispatch]', run: runRecordWorktree },
  'resolve-run-dir': { usage: 'resolve-run-dir [--spec-slug <slug>] [--mode <mode>] [--standalone <value>] [--create] [--root-only] [--archived]', run: runResolveRunDir },
  'sweep-shadow': { usage: 'sweep-shadow [--run <dir>] [--worktree <path>]', run: runSweepShadow },
  'adopt-run-dir': { usage: 'adopt-run-dir --run <main-checkout-run-dir> --worktree <worktree-path>', run: runAdoptRunDir },
  'record-pr': { usage: 'record-pr [--run <dir>] <number> <url>', run: runRecordPr },
  'manifest-init': { usage: 'manifest-init --run <parent-dir> --specs <n1,n2,...>', run: runManifestInit },
  'spec-status': { usage: 'spec-status --run <parent-dir> --spec <n> --status <pending|running|complete|failed|not-run> --phase <phase>', run: runSpecStatus },
  'close-run': { usage: 'close-run [--run <dir>]', run: runCloseRun },
  'delete-ledger': { usage: 'delete-ledger --run <dir> [--ledger <path>]', run: runDeleteLedger },
  'resolve-ledger': { usage: 'resolve-ledger --run <dir>', run: runResolveLedger },
  'ledger-row': { usage: 'ledger-row [--run <dir>] [--ledger <path>] (--phase <phase> (--item <text> | --item-file <path>) | --row <n>) --status <status> [--resolution <text> | --resolution-file <path>]', run: runLedgerRow },
  'teardown-run': { usage: 'teardown-run [--run <dir>] [--merged|--abandoned] [--remote-ref-only]', run: runTeardownRun },
  'archive-run': { usage: 'archive-run [--run <dir>]', run: runArchiveRun },
  'resolve-console': { usage: 'resolve-console --run <dir> [--approve <id,id,...>] [--decline <id,id,...>] [--reverse-failed <id,id,...>] [--filing-failed <id,id,...>] [--digested <id,id,...>]', run: runResolveConsole },
  'check-resume-freshness': { usage: 'check-resume-freshness [--run <dir>]', run: runCheckResumeFreshness },
  'check-staged-inventory': { usage: 'check-staged-inventory [--run <dir>]', run: runCheckStagedInventory },
  'check-session-residue': { usage: 'check-session-residue [--run <dir>]', run: runCheckSessionResidue },
  'check-pass-reentry': { usage: 'check-pass-reentry --run <dir> [--online]', run: runCheckPassReentry },
  'check-sibling-sessions': { usage: 'check-sibling-sessions --record <id-or-slug>', run: runCheckSiblingSessions },
  reconcile: { usage: 'reconcile [--dry-run] [--json] [--mcp-reachable] [--checks <c1,c2,...>]', run: runReconcile },
  'reconcile-summary': { usage: 'reconcile-summary', run: runReconcileSummary },
  'reconcile-background': { usage: 'reconcile-background', run: runReconcileBackground },
};

// Derived view of VERBS — verb -> usage line — so no second copy can drift.
const USAGE = Object.fromEntries(Object.entries(VERBS).map(([verb, { usage }]) => [verb, usage]));

// Own-property lookup: a prototype-chain name (`constructor`, `toString`, `__proto__`)
// is never a verb.
function verbFor(cmd) {
  return Object.hasOwn(VERBS, cmd) ? VERBS[cmd] : null;
}

// The usage listing printed after the unknown-verb / no-verb error line: one
// line per VERBS entry, then the harness hook events.
function usageText() {
  return 'claude-tweaks: hooks.js usage:\n'
    + Object.values(VERBS).map(({ usage }) => `  ${usage}\n`).join('')
    + `  <event>  (harness hook events, JSON on stdin: ${EVENTS.join(', ')})\n`;
}

// #1012, #4777: declared-flag sets, one per VERBS verb — exactly the keys of the
// table below. The unknown-flag guard in run() consults these sets for every
// verb and fails closed: a verb with no entry refuses every flag, and a flagless
// verb carries `[]`. `--help`/`-h` are never declared; run() intercepts both
// anywhere in the argument list (value positions included) before the
// undeclared-flag scan. An undeclared flag is refused on stderr with exit 1 (#4834).
// tests/hooks-js-flag-strict.test.js enforces the membership. The table gates
// flags only: archive-run keeps its ctxLib.resolveRunDir fallback, because
// unambiguousOnly is chosen per call site (resolveOpts), not by this table —
// the same holds for every resolveRunArg caller.
const KNOWN_FLAGS = {
  'archive-run': ['--run'],
  'close-run': ['--run'],
  'delete-ledger': ['--run', '--ledger'],
  'resolve-ledger': ['--run'],
  'ledger-row': ['--run', '--ledger', '--phase', '--item', '--item-file', '--status', '--resolution', '--resolution-file', '--row'],
  'record-worktree': ['--run', '--dispatch'],
  'record-pr': ['--run'],
  'manifest-init': ['--run', '--specs'],
  'spec-status': ['--run', '--spec', '--status', '--phase', '--now'],
  // `--remote-ref-only` (#3088) has been inert since #3490, because teardown-run never archives.
  // Remove it in two releases. (1) Drop it from the three skill-prose call sites
  // (`wrap-up/cleanup-procedures-execution.md` Section C steps 5 and 5.5, `flow/multispec-review-console.md`
  // Shared teardown step 7) and from their pins in `tests/scratch-worktree-remote-branch-delete.test.js`,
  // and every other prose mention or pin of it (`git grep -n -F -- --remote-ref-only`), in any release after the one that ships #3490. (2) Only in a release after (1) has shipped, remove
  // it from `KNOWN_FLAGS` and from its `VERBS` usage line here. Until then a session can still hold pre-(1) prose in context
  // while the running build's hooks.js is newer, and the unknown-flag guard would refuse that call.
  'teardown-run': ['--run', '--merged', '--abandoned', '--remote-ref-only'],
  'resolve-console': ['--run', '--approve', '--decline', '--reverse-failed', '--filing-failed', '--digested'],
  'check-pass-reentry': ['--run', '--online'],
  'resolve-run-dir': ['--spec-slug', '--mode', '--standalone', '--create', '--root-only', '--archived'],
  'sweep-shadow': ['--run', '--worktree'],
  'adopt-run-dir': ['--run', '--worktree'],
  'check-resume-freshness': ['--run'],
  'check-staged-inventory': ['--run'],
  'check-session-residue': ['--run'],
  'check-sibling-sessions': ['--record'],
  reconcile: ['--dry-run', '--json', '--mcp-reachable', '--checks'],
  'reconcile-summary': [],
  'reconcile-background': [],
};

// Declared flags that consume the following token as a value — the
// unknown-flag scan below skips that token rather than reading it as a flag.
// A "--" token in that position is refused instead: no declared value starts
// with "--", and the handler would otherwise read the stray flag as the value.
// One set for every verb: a flag name here takes a value on every verb that
// declares it, so it must never be a boolean flag on another verb.
const VALUE_FLAGS = new Set(['--run', '--specs', '--spec', '--status', '--phase', '--now', '--approve', '--decline', '--reverse-failed', '--filing-failed', '--digested', '--ledger', '--spec-slug', '--mode', '--standalone', '--worktree', '--record', '--checks', '--item', '--item-file', '--resolution', '--resolution-file', '--row']);

// Returns the first refused `--*` token in `args`: an undeclared flag, as
// `{ token, valueFlag: null }`, or any `--*` token sitting in a declared value
// flag's value position, as `{ token, valueFlag }` naming that flag. Returns
// null when nothing is refused. Scans the FULL argument list, not just a
// fixed position. A token consumed as a value is skipped, so run() checks
// --help and -h over every position separately (#1143's "anywhere in the
// argument list" guarantee).
function firstUnknownFlag(knownFlags, args) {
  const known = new Set(knownFlags);
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (typeof a !== 'string' || !a.startsWith('--')) continue;
    if (!known.has(a)) return { token: a, valueFlag: null };
    if (VALUE_FLAGS.has(a)) {
      // A value flag followed by a "--" token has no value: refuse that token.
      const next = args[i + 1];
      if (typeof next === 'string' && next.startsWith('--')) return { token: next, valueFlag: a };
      i += 1; // skip this flag's own value
    }
  }
  return null;
}

// Shared by the resolve-run-dir and spec-status subcommands below — each
// previously defined its own identical `--flag value` lookup closure over a
// different local array (`args` vs `rest`); one function taking the array
// explicitly instead of two copies that could drift.
function flagVal(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
}

function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

// #1586: minimal Levenshtein distance, used only to suggest the closest
// known subcommand on an unrecognized one (run()'s final EVENTS.includes
// fallthrough below). Small inputs only (verb names, a handful of
// characters each) — no need for a shared/optimized implementation.
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j += 1) d[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  return d[m][n];
}

// Nearest known verb by edit distance, for the unrecognized-subcommand error
// below — `null` when nothing is close enough to be a useful suggestion
// (arbitrarily far off, e.g. blank/empty cmd or a completely unrelated word).
function closestVerb(cmd, candidates) {
  if (!cmd) return null;
  let best = null;
  let bestDist = Infinity;
  for (const candidate of candidates) {
    const dist = levenshtein(cmd, candidate);
    if (dist < bestDist) { bestDist = dist; best = candidate; }
  }
  return bestDist <= Math.max(3, Math.ceil(cmd.length / 2)) ? best : null;
}

// #1452: `mainArchivedCandidate` below is only ever the run's OWN
// archive/{run-id} path — the one location archive-merged.js's archiveRunDir
// writes a `{status: 'archiving'}` claim stub to (writeRunState, before it
// ever attempts the git mv that can fail and leave that stub behind with
// nothing to clean it up). A plain `isDirectory` twin check can't tell that
// stub apart from a genuinely completed archive, so a single failed archival
// attempt on a worktree-local-fallback-eligible run dir permanently defeats
// this file's own #280/#1183/#1299 twin check afterward — every later retry
// reads the stub as "already archived elsewhere" and is refused as a shadow,
// even long after the claim's own TTL (context.js's ARCHIVE_CLAIM_TTL_MS)
// would let archive-merged.js's own archive pass treat it as abandoned and
// retry. Mirrors that exact staleness rule here so the two callers agree.
function isLiveArchiveTwin(p) {
  if (!isDirectory(p)) return false;
  const state = ctxLib.readRunState(p);
  if (state && state.status === 'archiving' && ctxLib.isStaleClaim(state)) return false;
  return true;
}

// #280: the one signal that distinguishes "harness-isolation left a real run
// dir trapped in this worktree" from "an ordinary stray directory that
// happens to sit under .claude-tweaks/pipelines/". A bare `mkdir` produces a
// directory too — that must never match — so the bar is that a pipeline step
// actually WROTE to it: one of the three files every initialized run dir
// carries at least one of (decisions.md from Manifesto/standalone-fallback
// init, run-state.json from a hook write, config.yml from the Manifesto).
function isInitializedRunDir(dir) {
  return ['decisions.md', 'run-state.json', 'config.yml']
    .some((marker) => fs.existsSync(path.join(dir, marker)));
}

// Shared by every #280/#1183/#1299/#1566 shape check below (whole-branch
// review finding — this used to be hand-copied at each call site): true when
// `resolved`, relative to `root`'s own .claude-tweaks/pipelines/, has a
// run-id-shaped LEADING segment — either directly, or one level deeper under
// archive/ (an archive/{id} shadow's run-id segment is relParts[1]; every
// other shape's is relParts[0]). Deliberately leading-segment-only, not
// length-exact: a multi-spec shadow (pipelines/{parent}/spec-N) is two
// segments deep and is still a legitimate run-dir shape (#1183) — only the
// leading segment needs to be run-id-shaped, whatever's nested beneath it.
// `root` must already be realpath'd if `resolved` is (callers pass matching
// pairs).
function pipelinesRunIdShape(root, resolved) {
  const pipelinesDir = path.join(root, '.claude-tweaks', 'pipelines');
  const relFromPipelines = path.relative(pipelinesDir, resolved);
  const inPipelines = isPathContained(resolved, pipelinesDir, { orEqual: true });
  const relParts = inPipelines ? relFromPipelines.split(path.sep) : [];
  const isArchiveShape = relParts[0] === 'archive';
  const runIdSegment = isArchiveShape ? relParts[1] : relParts[0];
  const runIdShaped = !!runIdSegment && ctxLib.RUN_ID_RE.test(runIdSegment);
  return {
    relFromPipelines, inPipelines, isArchiveShape, runIdSegment, runIdShaped,
  };
}

// Resolves an explicit `--run <path>` argument, validating it's a real
// directory, or falls back to ctxLib.resolveRunDir when --run is absent.
// Shared by record-worktree and close-run below so a future change to what
// counts as a valid --run path (e.g. also rejecting a directory that exists
// but isn't a real run dir, or resolving symlinks first) only needs to land
// once. `args` is the command's own argument list (cmd already stripped);
// when --run is found, its two-element span is spliced out of the returned
// `rest` so a caller with its own positional args (record-worktree's
// worktree path) can still find them regardless of flag placement. `resolveOpts`
// forwards unchanged to the implicit-fallback ctxLib.resolveRunDir call
// (used by every caller) — close-run passes
// { includeWorktreeForeign: true } so its fallback can still find and report
// a run bound to a different, still-live worktree (whole-branch review
// finding, pre-v6.110.0); every other caller omits it and keeps #1410's
// worktree-safe fallback.
// `resolveOpts.allowUninitialized` (#1566) is consulted by the plain
// anchored-directory branch below only (not the #280 worktree-local-fallback
// branch, which already requires initialization unconditionally): a real,
// anchored `--run` directory carrying none of decisions.md/run-state.json/
// config.yml is rejected unless the caller opts in. record-worktree is the
// sole legitimate first-writer in the dispatch mint-then-claim handoff
// (dispatch/SKILL.md Step 4 mkdir-only mints a run dir, flow/steps-and-gates.md
// case 2 adopts it with no config.yml yet, worktree-setup.md Step 4.5's
// record-worktree call performs the actual first write) — it opts in.
// archive-run also opts in: its own downstream logic gives a specific,
// more useful diagnostic (the orphaned-mint sweep) for a stale, never-claimed
// mint than a generic rejection here would. Every other of the 8 shared
// callers always targets an already-initialized run dir in real use.
// #1012: unambiguous-only implicit resolution for the five mutating verbs
// (resolveRunArg's `resolveOpts.unambiguousOnly`) — replaces the old
// "newest non-terminal run" guess (ctxLib.resolveRunDir) with a
// composite-identity-aware order:
//   1. PIPELINE_RUN_DIR env — resolved as-is, UNFILTERED (the write-time
//      ownership guard downstream is what protects this arm; an inherited
//      env var reaching a foreign run is a documented pollution vector,
//      #1038, and only an explicit --run may override a foreign verdict).
//   2. cwd-binding reverse lookup (ctxLib.findRunByWorktreePath) — a run
//      whose recorded worktree IS the caller's own cwd is provably this
//      caller's own run, even with N siblings live.
//   3. Otherwise, scan every non-terminal run dir and exclude any whose
//      classifyOwnership verdict against this caller is 'foreign' ('mine'
//      and 'indeterminate' both remain actionable — an unbound run may
//      still be the caller's, the same fail-open asymmetry resolveRun's own
//      fallback preserves). Exactly one survivor -> act on it.
//   4. Two or more survivors, or zero survivors among one-or-more total
//      candidates -> refuse, returning every non-terminal candidate
//      (annotated foreign/not) so the caller can render one paste-ready
//      `--run` line per candidate. Genuinely zero candidates system-wide
//      returns `candidates: null` instead, so the caller falls back to its
//      existing "no pipeline run dir found" message rather than an empty
//      refusal listing.
function resolveImplicitRunUnambiguous(cwd, env, callerIdentity) {
  if (env && env.PIPELINE_RUN_DIR) {
    try {
      // The returned value stays the raw env value (it is printed in paste-ready hints), and every later
      // fs call on it resolves against the real cwd, so a relative value counts only when the injected cwd
      // and the real one reach the same directory: the check and the later use then agree.
      const joined = fs.statSync(resolveAgainst(cwd, env.PIPELINE_RUN_DIR));
      const own = fs.statSync(env.PIPELINE_RUN_DIR);
      if (joined.isDirectory() && own.dev === joined.dev && own.ino === joined.ino) {
        return { runDir: env.PIPELINE_RUN_DIR, candidates: null };
      }
    } catch { /* fall through */ }
  }
  // #2783: `-adhoc-standalone` dirs are excluded from steps 2-4. One holds only
  // friction events, never pipeline state these verbs act on, and EnterWorktree
  // mints it after /flow's formal run, so it would win step 2's match.
  const boundHit = ctxLib.findRunByWorktreePath(cwd, cwd, { skipAdHoc: true });
  if (boundHit && boundHit.state && boundHit.state.status !== 'clean') {
    return { runDir: boundHit.runDir, candidates: null };
  }
  const all = ctxLib.listRunDirsWithState(cwd).filter(({ dir }) => !ctxLib.isAdHocRunDir(dir)); // newest-first, terminal runs excluded
  if (all.length === 0) return { runDir: null, candidates: null };
  const annotated = all.map(({ dir, state }) => ({
    dir,
    foreign: ctxLib.classifyOwnership(callerIdentity, state) === 'foreign',
  }));
  const survivors = annotated.filter((c) => !c.foreign);
  if (survivors.length === 1) return { runDir: survivors[0].dir, candidates: null };
  return { runDir: null, candidates: annotated };
}

// Shared refusal-listing renderer for the five mutating verbs' unambiguous-
// only resolution (#1012's Data / API Surface): one paste-ready `--run` line
// per non-terminal candidate, foreign ones annotated so the operator sees
// why they were excluded. `verb` is the literal subcommand name (e.g.
// 'close-run') so the printed line is directly copy-pasteable.
function renderCandidateRefusal(verb, candidates, env) {
  const lead = candidates.length >= 2
    ? 'claude-tweaks: multiple candidate runs — pass --run explicitly:'
    : 'claude-tweaks: the only candidate run(s) are recorded by another session/worktree — pass --run explicitly to act on one:';
  const lines = candidates.map(
    (c) => `  node "${pluginRoot(env)}/bin/hooks.js" ${verb} --run "${c.dir}"${c.foreign ? ' (recorded by another session/worktree)' : ''}`,
  );
  return [lead, ...lines].join('\n');
}

function resolveRunArg(args, cwd, env, resolveOpts) {
  const flagIdx = args.indexOf('--run');
  if (flagIdx === -1) {
    if (resolveOpts && resolveOpts.unambiguousOnly) {
      const { runDir, candidates } = resolveImplicitRunUnambiguous(cwd, env, resolveOpts.callerIdentity);
      return {
        runDir, invalidRunArg: null, rest: args, explicit: false, candidates,
      };
    }
    return { runDir: ctxLib.resolveRunDir(cwd, env, undefined, resolveOpts), invalidRunArg: null, rest: args, explicit: false };
  }
  const rest = args.slice();
  const rawCandidate = rest[flagIdx + 1];
  // An empty or whitespace-only value (the shape an unset $PIPELINE_RUN_DIR
  // expands to in shell) must never reach the guards/statSync/path-composition
  // below as a blank path (#1138) — reject it here, at the earliest parse
  // point, before any of that runs.
  const candidate = (rawCandidate && rawCandidate.trim() !== '') ? rawCandidate : null;
  rest.splice(flagIdx, 2);
  if (rawCandidate !== undefined && candidate === null) {
    return { runDir: null, invalidRunArg: '--run requires a value', rest, explicit: true };
  }
  // An explicit --run must resolve to a real directory — falling back to
  // resolveRunDir's "newest non-terminal run" scan on a bad path would
  // silently record against the WRONG run, defeating the reason --run
  // exists at all. Resolved once, against the `cwd` PARAMETER (not
  // deps.cwd()) — every current caller happens to pass deps.cwd() as
  // `cwd`, but the anchoring check below must honor the parameter it's
  // actually given, not assume the two are always the same value.
  let resolved = candidate ? path.resolve(cwd, candidate) : null;
  // Resolved once up front and reused below — a pure, cwd-keyed lookup, so
  // computing it a second time for the same `cwd` would just repeat it.
  const mainRoot = wtDetect.mainCheckoutRoot(cwd);
  // #3025: a bare run-id basename (no path separator) — dispatch/SKILL.md's
  // `$RUN_ID`, or a `<dir>` copied from the SessionStart notice's run list —
  // names a run dir under the main checkout's .claude-tweaks/pipelines/, not
  // a cwd-relative path. Resolve it there only when the cwd-relative reading
  // is not a directory; every anchoring/shape/initialization check below
  // still runs unchanged against the resolved path.
  if (resolved && !isDirectory(resolved) && !/[\\/]/.test(candidate)) {
    const underPipelines = mainRoot ? path.join(mainRoot, '.claude-tweaks', 'pipelines', candidate) : null;
    if (underPipelines && isDirectory(underPipelines)) resolved = underPipelines;
  }
  const isRealDir = resolved ? isDirectory(resolved) : false;
  if (isRealDir) {
    // #790/[IL-127]: a real directory is not enough — it must also resolve
    // under the main checkout, never a worktree-relative shadow copy. Mirrors
    // run-dir-resolve.js's identical adoption-time check for PIPELINE_RUN_DIR.
    if (!mainRoot) {
      // Distinct from the anchoring-rejection case below: mainCheckoutRoot()
      // returning null means no git repo could be determined at all (not a
      // repo, an unreadable ancestor, an unparseable .git file) — a
      // different failure than "exists, but resolves outside a KNOWN main
      // checkout". Mislabeling it as a worktree-shadow rejection would send
      // a reader hunting for the wrong problem.
      return {
        runDir: null,
        invalidRunArg: `${candidate} (${wtDetect.unanchoredRunDirNoRepoMessage(cwd)})`,
        rest,
        explicit: true,
      };
    }
    if (!wtDetect.isAnchoredUnderRoot(resolved, mainRoot)) {
      // #280/#1183: the general case above (a bare or stray worktree-local
      // directory) stays rejected — that's the [IL-96]/[IL-127] shadow this
      // anchoring check exists to prevent. The one narrow exception: a
      // session whose harness refused every write to the main checkout for
      // the whole session has no anchored copy to name at all, so its run
      // dir was legitimately initialized worktree-local as the only
      // available option (the incident #280 documents). Adopt it ONLY when
      // ALL of:
      //   (a) resolved sits inside a linked worktree of THIS SAME repo — not
      //       an arbitrary directory, and not an unrelated repo's checkout
      //       (#1183: the old check never verified this at all — any
      //       directory carrying a stray marker file was adopted);
      //   (b) that path, relative to the worktree's own
      //       .claude-tweaks/pipelines/, has a run-id-shaped leading segment
      //       (the same `RUN_ID_RE` shape context.js's own run-dir
      //       enumeration, iterRunDirsWithState, uses to distinguish a real
      //       pipeline run dir from an arbitrary directory);
      //   (c) it is already an INITIALIZED run dir — not merely a directory
      //       that exists, the same bar isInitializedRunDir states; and
      //   (d) no same-named run dir already exists at the SAME
      //       pipelines-relative path under the main checkout, which would
      //       make that copy the authoritative one instead — and, for an
      //       archive/{id} shadow specifically, no LIVE (non-archived) run
      //       dir exists under that same id either, since a run can be live
      //       under one id while a worktree-local session independently
      //       archived its own local copy under the same id (#1183 fix-wave);
      //       the mirror also holds for a LIVE-shape shadow: no ARCHIVED run
      //       dir exists under that same id at the main checkout either (#1299).
      // #1183: (d) used to join only path.basename(resolved), so a nested
      // multi-spec shadow (pipelines/{parent}/spec-N) or an archived shadow
      // (pipelines/archive/{id}) computed the wrong main-checkout candidate
      // (pipelines/spec-N, pipelines/{id} — neither ever exists) and was
      // adopted even though the anchored copy existed at the correct
      // nested/archived path. Comparing the full pipelines-relative path
      // fixes both shapes without special-casing either — an archive/{id}
      // shadow's run-id segment is relParts[1] (the archived run keeps its
      // original run-id-shaped directory name one level deeper); every
      // other shape's run-id segment is relParts[0].
      const candidateRepo = wtDetect.repoInfo(resolved);
      // #1183 fix-wave: repoInfo's repoRoot is realpath'd internally (safeReal),
      // but `resolved` above is not — a symlinked path component (macOS /tmp is
      // the common case) then makes the relative-path comparison below compare
      // a canonical root against a lexical path, producing a spurious `..`
      // prefix and wrongly rejecting a legitimate candidate. Realpath resolved
      // here too, mirroring pre-tool-use.js's shadowPipelineRunDir
      // (`const real = realTarget(resolved) || resolved;`). Only used for this
      // comparison — `runDir` below still returns the unresolved `resolved`,
      // matching isAnchoredUnderRoot(resolved, mainRoot) above.
      const realResolved = wtDetect.safeReal(resolved) || resolved;
      const sameRepo = !candidateRepo.indeterminate && candidateRepo.repoRoot && candidateRepo.isLinkedWorktree
        && wtDetect.mainCheckoutRoot(candidateRepo.repoRoot) === mainRoot;
      const {
        relFromPipelines, inPipelines, isArchiveShape, runIdSegment, runIdShaped,
      } = sameRepo
        ? pipelinesRunIdShape(candidateRepo.repoRoot, realResolved)
        : {
          relFromPipelines: null, inPipelines: false, isArchiveShape: false, runIdSegment: null, runIdShaped: false,
        };
      const mainCandidate = inPipelines ? path.join(mainRoot, '.claude-tweaks', 'pipelines', relFromPipelines) : null;
      // #1183 fix-wave: an archive/{id} shadow must also be checked against a LIVE
      // (non-archived) copy of the same run-id under the main checkout — a run can be
      // live under one id while a worktree-local session independently archived its own
      // local copy under the same id; checking only the archive/{id} path would miss that.
      const mainLiveCandidate = (inPipelines && isArchiveShape && runIdSegment)
        ? path.join(mainRoot, '.claude-tweaks', 'pipelines', runIdSegment)
        : null;
      // #1299: the mirror direction — a LIVE-shape shadow (relParts[0] !==
      // 'archive') must also be checked against an ARCHIVED copy of the same
      // run-id under the main checkout. A run can be archived under one id at
      // the main checkout while a worktree-local session independently kept
      // (or re-created) a live copy under the same id; checking only the
      // live/live path (mainCandidate) would miss that, mirroring the exact
      // gap #1183 closed for the opposite (archive-shape) direction above.
      const mainArchivedCandidate = (inPipelines && !isArchiveShape && runIdSegment)
        ? path.join(mainRoot, '.claude-tweaks', 'pipelines', 'archive', runIdSegment)
        : null;
      // isDirectory/isLiveArchiveTwin already fail closed (try/catch) on a
      // null path, so no separate truthiness guard is needed for
      // mainLiveCandidate/mainArchivedCandidate — mirrors how mainCandidate
      // above is passed through unguarded. mainArchivedCandidate uses the
      // staleness-aware check (see isLiveArchiveTwin above, #1452) — the
      // other two are never where archiveRunDir writes its 'archiving' claim
      // stub, so a plain existence check is correct for them.
      const twinExists = isDirectory(mainCandidate) || isDirectory(mainLiveCandidate)
        || isLiveArchiveTwin(mainArchivedCandidate);
      // `inPipelines` is provably implied by `runIdShaped` here (relParts, and so
      // runIdSegment, is only ever populated when inPipelines is true) — kept explicit
      // anyway as a self-documenting invariant a future edit to relParts/runIdSegment's
      // derivation could otherwise silently break without either variable's own name
      // signaling that it depends on the other.
      if (sameRepo && inPipelines && runIdShaped && isInitializedRunDir(resolved) && !twinExists) {
        return {
          runDir: resolved, invalidRunArg: null, rest, explicit: true, worktreeLocalFallback: true,
        };
      }
      return {
        runDir: null,
        invalidRunArg: `${candidate} (exists, but not anchored under the main checkout at ${mainRoot} — refusing a worktree-relative shadow run dir; see resolve-run-dir)`,
        rest,
        explicit: true,
      };
    }
    // #1566 whole-branch-review follow-up: every real run dir lives under
    // .claude-tweaks/pipelines/ by construction, so this shape bar applies
    // unconditionally — not just inside the allowUninitialized branch below.
    // Without it, an anchored-but-arbitrary directory elsewhere under the
    // main checkout that happened to carry a file literally named
    // decisions.md/run-state.json/config.yml would satisfy isInitializedRunDir
    // and sail straight through to the `return` below untouched, reopening a
    // narrower variant of the exact vulnerability the isInitializedRunDir
    // gate exists to close. mainRoot is realpath'd (mainCheckoutRoot's own
    // safeReal), `resolved` is not — realpath it for this comparison only,
    // mirroring the #1183 fix-wave's identical treatment of realResolved
    // above, or a symlinked path component (macOS /tmp, most test sandboxes)
    // produces a spurious `..` prefix and wrongly rejects a legitimate run dir.
    const shape = pipelinesRunIdShape(mainRoot, wtDetect.safeReal(resolved) || resolved);
    if (!shape.inPipelines || !shape.runIdShaped) {
      return {
        runDir: null,
        invalidRunArg: `${candidate} (exists under the main checkout, but is not a run-id-shaped directory under .claude-tweaks/pipelines/ — refusing to treat an arbitrary anchored directory as a run dir; see resolve-run-dir)`,
        rest,
        explicit: true,
      };
    }
    // isInitializedRunDir is the same bar #280's fallback branch above
    // already applies to its own narrower case. Unlike that branch,
    // record-worktree's fresh-mint pattern (dispatch's mkdir-only mint,
    // adopted with no config.yml by flow's case 2) means an uninitialized
    // target is sometimes legitimate here — resolveOpts.allowUninitialized
    // is the caller's explicit opt-in for that (see this function's header).
    // The pipelines-shape check above already confirmed this is a
    // run-id-shaped directory, not an arbitrary anchored one (#1566's bare
    // `--run .` repro), so allowUninitialized only ever licenses a genuine
    // fresh-mint pipeline run dir.
    if (!isInitializedRunDir(resolved) && !(resolveOpts && resolveOpts.allowUninitialized)) {
      return {
        runDir: null,
        invalidRunArg: `${candidate} (exists under the main checkout, but is not an initialized run dir — carries none of decisions.md/run-state.json/config.yml; see resolve-run-dir)`,
        rest,
        explicit: true,
      };
    }
    return { runDir: resolved, invalidRunArg: null, rest, explicit: true };
  }
  return { runDir: null, invalidRunArg: candidate || '(missing value)', rest, explicit: true };
}

// #280: prints the worktree-local-fallback disclosure resolveRunArg's
// `worktreeLocalFallback` flag calls for — shared by every call site so a
// future one can't silently omit it the way six of the seven did before this
// fix (review finding: the disclosure was wired only at record-worktree).
function reportWorktreeLocalFallback(runDir, worktreeLocalFallback, write) {
  if (!worktreeLocalFallback) return;
  write(`claude-tweaks: --run ${runDir} resolved via the worktree-local fallback (#280) — no anchored copy exists under the main checkout; this run's state lives only in this worktree until merge.\n`);
}

// #2409: copies exactly `decisions.md`, `report.md` (each if present), and
// `staged/` (recursively, if present and non-empty) from `runDir` into
// `destDir` — nothing else, and never fabricated: whatever is on disk at
// `runDir` is copied byte-for-byte. Returns the list of names actually
// copied, in this fixed order, for adopt-run-dir's one-line-per-file
// confirmation. `destDir` is only ever created (mkdirSync recursive) when
// there is at least one file to place in it — an empty destination tree is
// never created pointlessly (mirrors bin/stage-item.js's own "nothing to
// do" posture).
function copyRunDirAuditFiles(runDir, destDir) {
  const copied = [];
  let destReady = false;
  const ensureDest = () => {
    if (!destReady) { fs.mkdirSync(destDir, { recursive: true }); destReady = true; }
  };
  const decisionsSrc = path.join(runDir, 'decisions.md');
  if (fs.existsSync(decisionsSrc)) {
    ensureDest();
    fs.copyFileSync(decisionsSrc, path.join(destDir, 'decisions.md'));
    copied.push('decisions.md');
  }
  const reportSrc = path.join(runDir, 'report.md');
  if (fs.existsSync(reportSrc)) {
    ensureDest();
    fs.copyFileSync(reportSrc, path.join(destDir, 'report.md'));
    copied.push('report.md');
  }
  const stagedSrc = path.join(runDir, 'staged');
  if (fs.existsSync(stagedSrc) && fs.readdirSync(stagedSrc).length > 0) {
    ensureDest();
    fs.cpSync(stagedSrc, path.join(destDir, 'staged'), { recursive: true });
    copied.push('staged/');
  }
  return copied;
}

async function runRecordWorktree(argv, deps) {
  // --run <path> pins the target run dir explicitly, mirroring close-run
  // below — without it, this always fell through to resolveRunDir's
  // "newest non-terminal run" fallback, which a stale never-closed run
  // could win over the run genuinely making this call.
  const {
    runDir, invalidRunArg, rest, worktreeLocalFallback, explicit,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { allowUninitialized: true });
  // #3225: `--dispatch` (boolean, any position) marks the run as bound by
  // /claude-tweaks:dispatch before call 1 — checkDispatchConfigGate
  // (bin/lib/hooks/pre-tool-use.js) then denies git writes in this worktree
  // until /claude-tweaks:flow Step 3 writes config.yml. Stripped before the
  // positional lookup so it can never be read as the worktree path.
  const dispatch = rest.includes('--dispatch');
  const positional = rest.filter((a) => a !== '--dispatch');
  const worktreeArg = positional[0];
  // #1124: every real caller already passes --run explicitly (build's
  // worktree-setup.md Step 4.5, the run-resume-freshness re-stamp, the
  // subagent-dispatch-core re-stamp) — nothing legitimate depends on the
  // implicit fallback below. An invocation that omits --run previously fell
  // through to resolveRunDir's "newest non-terminal run" GUESS and could
  // silently clobber a DIFFERENT live session's run-state.json (reproduced
  // 3x independently on 2026-08-20, across three different dispatched
  // subagents). Never guess here: refuse loudly, before this handler ever
  // gets a chance to WRITE anything — a true no-op, non-zero exit. (A bare
  // or malformed `--help` no longer reaches this branch at all — #1143's
  // dedicated guard above intercepts it first, before `resolveRunArg` ever
  // runs. `resolveRunArg` itself still runs unconditionally on every other
  // no-`--run` path below, and still calls `ctxLib.resolveRunDir` — a real
  // scan of sibling run-state.json files — whose result this branch simply
  // discards; the guarantee here is "no write," not "no read.")
  if (!explicit) {
    deps.stdout('claude-tweaks: record-worktree requires --run — worktree not recorded\n');
    return 1;
  }
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — worktree not recorded\n`);
  } else if (worktreeArg && worktreeArg.startsWith('-')) {
    // An unrecognized flag landing in the worktree-path position must
    // never be treated as a literal path — this is the exact shape every
    // observed incident hit (a stray --help specifically no longer reaches
    // this far — #1143's dedicated guard above intercepts it first).
    deps.stdout(`claude-tweaks: unrecognized argument ${worktreeArg} — worktree not recorded\n`);
    return 1;
  } else if (runDir && worktreeArg) {
    // Stamp the owning session so E1 can scope enforcement to it. Absent env
    // var: omit the key rather than write null — an env-less re-record must
    // not clobber a previous stamp.
    const patch = { worktree: path.resolve(deps.cwd(), worktreeArg), status: 'active' };
    if (deps.env.CLAUDE_CODE_SESSION_ID) patch.sessionId = deps.env.CLAUDE_CODE_SESSION_ID;
    // #3845: the owning Claude Code process, so session-end can tell a nested
    // `claude -p` from the owner. Omitted when absent, like sessionId.
    Object.assign(patch, ctxLib.ownerPidPatch(deps.env));
    if (dispatch) {
      // Permanent for the run's lifetime: only ever written true, never
      // false, so a later plain re-stamp (no --dispatch) cannot clear it.
      patch.dispatched = true;
      // #3711: the session that ran `--dispatch`, written ONLY by that flag. A plain
      // re-stamp — a human resuming the run (run-resume-freshness.md) — overwrites
      // sessionId but never writes or clears this, so bin/lib/dispatch/task-call.js
      // can tell the dispatching session from a later resumer. With no session id it
      // is written as null, not omitted: an absent key reads as a pre-#3711 run-state
      // and falls back to sessionId, which a later resume re-stamps with the resumer's
      // id — null is present but never matches, so that resume reads as human-run.
      patch.dispatchSessionId = deps.env.CLAUDE_CODE_SESSION_ID || null;
      if (!patch.dispatchSessionId) {
        deps.stderr('claude-tweaks: record-worktree --dispatch without CLAUDE_CODE_SESSION_ID — dispatchSessionId recorded as null; wrap-up will treat this run as human-run\n');
      }
    }
    // #3973: the owner block, only with a session id (record-worktree is the adoption
    // path, so it replaces another session's block).
    const result = ctxLib.writeRunState(runDir,
      ctxLib.patchWithOwnerBlock(patch, deps.env.CLAUDE_CODE_SESSION_ID, { replacesSessionId: true, env: deps.env }),
      { env: deps.env });
    if (result) {
      deps.stdout(`claude-tweaks: worktree recorded for ${path.basename(runDir)}\n`);
    } else {
      deps.stdout(`claude-tweaks: failed to record worktree for ${path.basename(runDir)} — run-state.json could not be written\n`);
    }
  } else {
    // runDir resolved but worktreeArg is falsy — the only remaining case
    // in this chain (with --run now required above, invalidRunArg is
    // falsy here only when runDir already resolved to a real directory —
    // see resolveRunArg: runDir is null iff invalidRunArg is truthy).
    // Without this branch, a call that omits the worktree positional
    // (e.g. "record-worktree --run <dir>" with nothing after)
    // printed nothing and exited 0, indistinguishable from success.
    deps.stdout(`claude-tweaks: no worktree path given for ${path.basename(runDir)} — worktree not recorded\n`);
  }
  return 0;
}

async function runResolveRunDir(argv, deps) {
  // #692: the tool _shared/pipeline-run-dir.md's Anchoring section points
  // callers at, so a skill step gets the anchored $RUN_ROOT/run directory
  // as one command instead of composing `git rev-parse --git-common-dir`
  // inline — the composition that produced the worktree-local shadow
  // ([IL-127]) this command exists to stop happening again. Unlike every
  // other subcommand in this dispatcher, this one has a genuine non-zero
  // exit code: it is invoked directly from skill prose (never as a hook
  // event), and a skill step needs a real signal to branch on when nothing
  // resolves or an inherited PIPELINE_RUN_DIR turns out to be a shadow.
  const args = argv.slice(1);
  let result;
  try {
    result = require('./lib/hooks/run-dir-resolve').resolve({
      cwd: deps.cwd(),
      env: deps.env,
      specSlug: flagVal(args, '--spec-slug'),
      mode: flagVal(args, '--mode'),
      standalone: flagVal(args, '--standalone'),
      create: args.includes('--create'),
      rootOnly: args.includes('--root-only'),
      archived: args.includes('--archived'),
    });
  } catch (e) {
    deps.stderr(`claude-tweaks: resolve-run-dir: unexpected error — ${e && e.message ? e.message : e}\n`);
    return 1;
  }
  if (result.ok) {
    deps.stdout(result.path + '\n');
    return 0;
  }
  deps.stderr(`claude-tweaks: resolve-run-dir: ${result.message}\n`);
  return 1;
}

async function runSweepShadow(argv, deps) {
  // Promotes curation-engine.md §4's post-fan-out shadow sweep from an
  // inline bash snippet to this verb (#738). --run/--worktree are the raw
  // PIPELINE_RUN_DIR/WORKTREE values as a judge dispatch would set them —
  // sweepShadow() itself does the `pwd -P`-style normalization and the
  // anchoring/same-path checks, so unlike record-worktree/record-pr/
  // close-run this does NOT go through resolveRunArg: --worktree is
  // legitimately a linked worktree, which resolveRunArg's anchoring check
  // would reject outright, and --run's own "is it under the main
  // checkout" question is exactly the sweep's own diagnostic, not a
  // separate gate ahead of it.
  const args = argv.slice(1);
  const runArg = flagVal(args, '--run');
  const worktreeArg = flagVal(args, '--worktree');
  const mainRoot = wtDetect.mainCheckoutRoot(deps.cwd());
  if (!mainRoot) {
    deps.stdout(`sweep: ${wtDetect.unanchoredRunDirNoRepoMessage(deps.cwd())} — not swept\n`);
    return 1;
  }
  const { sweepShadow } = require('./lib/hooks/sweep-shadow');
  const result = sweepShadow({
    runRoot: mainRoot,
    pipelineRunDir: runArg ? path.resolve(deps.cwd(), runArg) : runArg,
    worktree: worktreeArg ? path.resolve(deps.cwd(), worktreeArg) : worktreeArg,
  });
  for (const line of result.lines) deps.stdout(line + '\n');
  return result.diagnostic ? 1 : 0;
}

async function runAdoptRunDir(argv, deps) {
  // #2409: copies a run dir's decisions.md/report.md/staged/** from the
  // main checkout into a worktree's own copy of that path — the
  // sanctioned procedure tidy/step-7-5-worktree-always.md's
  // copy-then-commit paragraph documents (mirroring work/{n}-spec.md's
  // exception, _shared/pipeline-run-dir.md's Anchoring section). Exists
  // because checkPipelineShadowGuard (the PreToolUse guard refusing to
  // CREATE a new top-level pipeline run dir inside a linked worktree)
  // pattern-matches literal mkdir/cp/redirect shell syntax in a Bash
  // command's text — a plain Node CLI whose own invocation carries none
  // of those tokens sidesteps that guard the same way bin/log-decision.js/
  // bin/stage-item.js/bin/set-config.js/bin/set-verify-expectations.js
  // already do, without special-casing this procedure inside the guard
  // itself. Unlike those four (anchored --run only), this verb also
  // validates --worktree is a real linked worktree of THIS repo
  // (worktree-detect.js's repoInfo(), _shared/worktree-setup.md's
  // "Adopt-or-create" section), which is why it lives here as a hooks.js
  // subcommand rather than another
  // standalone sibling CLI (docs/hooks.md's "state genuinely coupled to
  // hook enforcement itself" carve-out).
  //
  // Exit codes mirror bin/log-decision.js's scheme (2 malformed
  // invocation, 3 run dir/worktree invalid), not the six EVENTS' own
  // always-exit-0 invariant: like resolve-run-dir above, this verb is
  // invoked directly from skill prose, never as a harness-dispatched hook
  // event, so a real, meaningful non-zero exit is safe here.
  const args = argv.slice(1);
  const runArg = flagVal(args, '--run');
  const worktreeArg = flagVal(args, '--worktree');
  if (!runArg || !worktreeArg) {
    deps.stderr(`claude-tweaks: usage: ${USAGE['adopt-run-dir']}\n`);
    return 2;
  }
  let target;
  try {
    // mainRoot: null deliberately bypasses resolveTarget's own cwd-derived
    // domain match (it would otherwise anchor against deps.cwd()'s repo,
    // which is not necessarily either side of the --worktree/--run pairing
    // this verb actually compares) while still enforcing its structural
    // check: a `.git` FILE ancestor (a linked worktree/submodule) is always
    // refused, never adopted as if it were the main checkout, and a dir
    // outside .claude-tweaks/pipelines/ is refused as not-a-run-dir (#5830).
    target = require('./lib/log-decision/append').resolveTarget({ runDir: runArg, cwd: deps.cwd(), mainRoot: null });
  } catch (err) {
    deps.stderr(`claude-tweaks: adopt-run-dir: ${err && err.message}\n`);
    return 3;
  }
  if (!target.ok) {
    if (target.reason === 'missing') {
      deps.stderr(`claude-tweaks: adopt-run-dir: run dir does not exist: ${runArg}\n`);
    } else {
      deps.stderr(`claude-tweaks: adopt-run-dir: run dir is not anchored under the main checkout's .claude-tweaks/pipelines (a worktree-local shadow, or a directory outside pipelines/): ${runArg} — resolve $RUN_ROOT per _shared/pipeline-run-dir.md's Anchoring section and pass the main-checkout path\n`);
    }
    return 3;
  }
  const runDir = path.dirname(target.file);
  // Derived from the run dir itself, not deps.cwd(): "this repo" for the
  // --worktree domain-match below must be the run dir's own repo, so a
  // caller invoked from an unrelated cwd (or from a foreign worktree) still
  // gets a correct verdict rather than one that accidentally reflects cwd's
  // repo instead. Guaranteed non-null: target.ok above already proved the
  // nearest .git ancestor of runDir is a DIRECTORY (not a worktree/submodule
  // file pointer), and mainCheckoutRoot's walk-up hits that exact same
  // directory first.
  const mainRoot = wtDetect.mainCheckoutRoot(runDir);
  const resolvedWorktree = path.resolve(deps.cwd(), worktreeArg);
  if (!isDirectory(resolvedWorktree)) {
    deps.stderr(`claude-tweaks: adopt-run-dir: --worktree does not exist or is not a directory: ${worktreeArg}\n`);
    return 3;
  }
  const info = wtDetect.repoInfo(resolvedWorktree);
  if (info.indeterminate || !info.isLinkedWorktree || wtDetect.mainCheckoutRoot(resolvedWorktree) !== mainRoot) {
    deps.stderr(`claude-tweaks: adopt-run-dir: --worktree ${worktreeArg} is not a linked git worktree of this repo\n`);
    return 3;
  }
  const destDir = path.join(resolvedWorktree, '.claude-tweaks', 'pipelines', path.basename(runDir));
  const copied = copyRunDirAuditFiles(runDir, destDir);
  if (copied.length === 0) {
    deps.stdout(`claude-tweaks: adopt-run-dir: nothing to copy for ${path.basename(runDir)} (no decisions.md, report.md, or staged/ present)\n`);
    return 0;
  }
  for (const name of copied) deps.stdout(`copied: ${name}\n`);
  return 0;
}

async function runRecordPr(argv, deps) {
  // Mirrors record-worktree's shape: --run <path> pins the target run dir
  // explicitly (falls back to #1012's unambiguous-only resolution when
  // absent), positional args after it are the PR number and URL.
  // run-state.json is written only through hooks.js verbs (CLAUDE.md's
  // write-ownership rule) — this is the sanctioned verb for the pr-early
  // run lifecycle's { number, url } field (#409).
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const {
    runDir, invalidRunArg, rest, worktreeLocalFallback, explicit, candidates,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity });
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  const numberArg = rest[0];
  const urlArg = rest[1];
  const number = Number(numberArg);
  // #1012: an implicit resolution (no --run) whose resolved run still
  // classifies 'foreign' (only reachable via the env-var arm — steps 2/3
  // already exclude foreign candidates by construction) refuses the write.
  // Explicit --run always bypasses this, same as close-run's advisory.
  const implicitForeign = !explicit && runDir
    && ctxLib.classifyOwnership(callerIdentity, ctxLib.readRunState(runDir)) === 'foreign';
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — PR not recorded\n`);
  } else if (candidates) {
    deps.stdout(`${renderCandidateRefusal('record-pr', candidates, deps.env)}\nPR not recorded.\n`);
  } else if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — PR not recorded\n');
  } else if (implicitForeign) {
    deps.stdout(`claude-tweaks: run ${path.basename(runDir)} was recorded by another session/worktree — refusing to record a PR against it without an explicit --run\n`);
  } else if (!numberArg || !Number.isInteger(number) || number <= 0 || !urlArg) {
    deps.stdout(`claude-tweaks: usage: ${USAGE['record-pr']} — PR not recorded\n`);
  } else {
    // Record the branch alongside the PR while the worktree is still live —
    // this is the one moment it is reliably knowable. run-integrity.js's
    // torn-down-worktree fallback (#1672) reads it back later, when
    // `git worktree list` no longer has an entry to derive it from.
    // Best-effort: a run with no recorded worktree, or a derivation that
    // comes back null, simply records {number, url} as before.
    // Guarded because this is the first external-process call in a verb that
    // previously had none: without the guard, a throw here would exit 1 with
    // `claude-tweaks: record-pr: …` (#4932) and still skip writeRunState — the
    // PR would not be recorded, while every other failure branch in this verb
    // prints a "not recorded" notice. Degrading to the pre-#1672 {number, url}
    // write is the correct best-effort outcome.
    let prBranch = null;
    try {
      prBranch = deriveBranch(repoRootOf(runDir), ctxLib.readRunState(runDir)?.worktree || null);
    } catch { prBranch = null; }
    const prField = prBranch ? { number, url: urlArg, branch: prBranch } : { number, url: urlArg };
    const result = ctxLib.writeRunState(runDir, { pr: prField }, { env: deps.env });
    if (result) {
      deps.stdout(`claude-tweaks: PR #${number} recorded for ${path.basename(runDir)}\n`);
    } else {
      deps.stdout(`claude-tweaks: failed to record PR for ${path.basename(runDir)} — run-state.json could not be written\n`);
    }
  }
  return 0;
}

async function runManifestInit(argv, deps) {
  // Creates a multi-spec parent run dir's manifest.yml (#3035) — the
  // counterpart to spec-status, which only updates an existing one. Same
  // --run shape and implicit-foreign guard as spec-status. Idempotent: an
  // existing manifest keeps every spec's status/startedAt/phases[].
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const {
    runDir, invalidRunArg, rest, worktreeLocalFallback, explicit, candidates,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity });
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  const specsArg = flagVal(rest, '--specs');
  const implicitForeign = !explicit && runDir
    && ctxLib.classifyOwnership(callerIdentity, ctxLib.readRunState(runDir)) === 'foreign';
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — manifest not initialized\n`);
  } else if (candidates) {
    deps.stdout(`${renderCandidateRefusal('manifest-init', candidates, deps.env)}\nManifest not initialized.\n`);
  } else if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — manifest not initialized\n');
  } else if (implicitForeign) {
    deps.stdout(`claude-tweaks: run ${path.basename(runDir)} was recorded by another session/worktree — refusing to initialize its manifest without an explicit --run\n`);
  } else if (!specsArg) {
    deps.stdout(`claude-tweaks: usage: ${USAGE['manifest-init']} — manifest not initialized\n`);
  } else {
    const result = specStatusLib.manifestInit({
      runDir,
      specs: specsArg.split(','),
      parent: `.claude-tweaks/pipelines/${path.basename(runDir)}/`,
    });
    if (!result.ok) {
      deps.stdout(`claude-tweaks: manifest not initialized for ${path.basename(runDir)} (${result.reason})\n`);
    } else {
      deps.stdout(`claude-tweaks: manifest.yml ready at ${path.basename(runDir)} — ${result.manifest.multispec.specs.length} specs (${result.added.length} added, ${result.existing.length} already present)\n`);
    }
  }
  return 0;
}

async function runSpecStatus(argv, deps) {
  // Couples a multi-spec manifest.yml status transition to the
  // `## Flow: Running ...` progress banner (#690) — one call does both,
  // so a phase transition can't happen without the banner (and vice
  // versa). --run mirrors record-worktree/record-pr's shape: it names
  // the multi-spec PARENT run dir (where manifest.yml lives — see
  // multi-spec.md's "Run directory layout"), never a per-spec
  // PIPELINE_RUN_DIR subdirectory.
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const {
    runDir, invalidRunArg, rest, worktreeLocalFallback, explicit, candidates,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity });
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  const specArg = flagVal(rest, '--spec');
  const statusArg = flagVal(rest, '--status');
  const phaseArg = flagVal(rest, '--phase');
  const nowArg = flagVal(rest, '--now'); // test-only clock override; real callers omit it
  // #1012: see record-pr's identical guard above.
  const implicitForeign = !explicit && runDir
    && ctxLib.classifyOwnership(callerIdentity, ctxLib.readRunState(runDir)) === 'foreign';
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — spec status not recorded\n`);
  } else if (candidates) {
    deps.stdout(`${renderCandidateRefusal('spec-status', candidates, deps.env)}\nSpec status not recorded.\n`);
  } else if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — spec status not recorded\n');
  } else if (implicitForeign) {
    deps.stdout(`claude-tweaks: run ${path.basename(runDir)} was recorded by another session/worktree — refusing to record spec status against it without an explicit --run\n`);
  } else if (!specArg || !statusArg || !phaseArg) {
    deps.stdout(`claude-tweaks: usage: ${USAGE['spec-status']} — spec status not recorded\n`);
  } else {
    const result = specStatusLib.transitionSpec({
      runDir, specId: specArg, status: statusArg, phase: phaseArg,
      now: nowArg ? new Date(nowArg) : new Date(),
    });
    if (!result.ok) {
      const detail = result.reason === 'no-manifest'
        ? `no manifest.yml at ${path.basename(runDir)} — create it first: node "${pluginRoot(deps.env)}/bin/hooks.js" manifest-init --run "${runDir}" --specs <n1,n2,...>`
        : `no manifest.yml at ${path.basename(runDir)}, or spec/status/phase invalid`;
      deps.stdout(`claude-tweaks: spec status not recorded for spec #${specArg} (${result.reason}) — ${detail}\n`);
    } else {
      deps.stdout(result.banner + '\n');
      if (result.summaryLine) deps.stdout(result.summaryLine + '\n');
    }
  }
  return 0;
}

async function runCloseRun(argv, deps) {
  // #1012: unambiguousOnly replaces the old includeWorktreeForeign
  // opt-out — that existed only so a bare close-run could still FIND a
  // worktree-foreign run in order to report it via closeRunState's own
  // foreignOwner advisory. The new resolution already reports exactly
  // that: when the only candidate is foreign, it refuses and lists it
  // (annotated) rather than silently resolving into it.
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const {
    runDir, invalidRunArg, explicit, worktreeLocalFallback, candidates,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity });
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — run not closed\n`);
    return 1;
  } else if (candidates) {
    deps.stdout(`${renderCandidateRefusal('close-run', candidates, deps.env)}\nRun not closed.\n`);
  } else if (runDir) {
    const r = closeRunState(runDir, { explicit, callerIdentity });
    if (r.status === 'missing') {
      deps.stdout(`claude-tweaks: run ${path.basename(runDir)} no longer exists on disk (already archived or removed) — run not closed\n`);
      return 0;
    }
    if (r.status === 'refused-foreign') {
      deps.stdout(`claude-tweaks: run ${path.basename(runDir)} was recorded by another session — refusing to close it without an explicit --run\n`);
      return 0;
    }
    if (r.status === 'refused-live-worktree') {
      deps.stdout(`claude-tweaks: run ${path.basename(runDir)} still has a live worktree on disk — refusing to close it without an explicit --run\n`);
      return 0;
    }
    if (r.foreignOwner) {
      deps.stdout(`claude-tweaks: closing run ${path.basename(runDir)} recorded by another session\n`);
    }
    if (!r.wrapupSeen) {
      deps.stdout(
        `claude-tweaks: closing run ${path.basename(runDir)} with no recorded wrap-up invocation — ` +
        'expected if wrap-up was run manually (typed slash commands leave no ledger event); ' +
        'otherwise consider /claude-tweaks:wrap-up before closing. Event recorded: close-without-wrapup.\n',
      );
    }
    if (r.notYetArchived) {
      deps.stdout(
        `claude-tweaks: run ${path.basename(runDir)} still holds un-archived work/ content — ` +
        'expected at this point in the normal wrap-up sequence (close-run always runs before archive-run); ' +
        'archival is still pending and will happen via the next routine reconcile pass, or you can archive it now: ' +
        `node "${pluginRoot(deps.env)}/bin/hooks.js" archive-run --run "${runDir}"\n`,
      );
    }
    if (!r.writeOk) {
      deps.stdout(`claude-tweaks: failed to close run ${path.basename(runDir)} — run-state.json could not be written\n`);
    }
    if (r.status === 'closed' && r.writeOk) {
      // #5555: timing.json is written in-process, inside at-close's own time bound; lazy so no hook event loads it.
      try { await require('./lib/timing/at-close').writeTimingAtCloseSafe(runDir, { env: deps.env }); } catch (err) {
        // The module itself failed to load, so the SKIP line is written without it.
        try { require('./lib/log-decision/timing-skip').logTimingFailure(runDir, 'timing module failed to load', err); } catch { /* a failed trace line never fails the close */ }
      }
    }
  } else {
    // No --run was given (or it resolved to nothing) and resolveRunDir's
    // fallback also found no run dir — the only remaining case in this
    // chain. Without this branch, a call that can't resolve any run dir
    // printed nothing and exited 0, indistinguishable from success.
    deps.stdout('claude-tweaks: no pipeline run dir found — run not closed\n');
  }
  return 0;
}

// #5637: the checkout a ledger verb reads for a run — its `worktree`, else the `worktreeAtClose` a close kept (a
// closed or parked run has no `worktree`; falling back to the caller's cwd there acts on whatever checkout the caller
// stands in). A missing recorded directory is still that run's: the verbs report not found from it. A `clean` run
// that recorded no worktree at all resolves to null (the run directory's own ledger only, never a checkout); any
// other run with none (state unreadable, a run mid-flight on the previous release) keeps the caller's cwd. The
// `archiving` stub archive-merged writes into an archive directory (`worktree: null`) is closed the same way.
function runLedgerWorktree(state, cwd) {
  return ctxLib.priorWorktree(state) || (state && (state.status === 'clean' || state.status === 'archiving') ? null : cwd);
}

// #5637: a closed run's `worktreeAtClose` may since have been reused by another run. -> { worktree, holder }: the
// checkout runLedgerWorktree names, with `worktree` null and `holder` the other run's directory name when that
// checkout is the recorded `worktree` of another run that is not finished (findRunsByWorktreePath yields only
// non-clean runs; an ad-hoc directory holds friction events, never a ledger). Only a run with no live `worktree`
// of its own is tested; the run's own directory is excluded.
function runLedgerCheckout(state, cwd, runDir) {
  const worktree = runLedgerWorktree(state, cwd);
  if (!worktree || worktree !== ctxLib.priorWorktree(state) || state.worktree) return { worktree, holder: null };
  // The run dir is passed as the lookup's cwd on purpose: the scan anchors on the main checkout found by walking up
  // from it, which is always this run's own repository, whatever directory the verb was called from.
  const other = ctxLib.findRunsByWorktreePath(runDir, worktree, runDir).find((r) => !ctxLib.isAdHocRunDir(r.runDir));
  return other ? { worktree: null, holder: path.basename(other.runDir) } : { worktree, holder: null };
}

// #5637: whether a closed run's docs/plans ledger names that run — ledger-residue's attribution of the run directory
// (the filename's number tokens, the heading's `#N`, else the slug), or a heading `#N` that is one of the run's records.
function ledgerNamesRun(ledgerName, text, runDir, records) {
  const { ledgerRunDirs } = require('./lib/reconcile/ledger-residue');
  if (ledgerRunDirs(ledgerName, text, [path.basename(runDir)]).length > 0) return true;
  const heading = String(text).split(/\r?\n/)[0] || '';
  const recordNumbers = records.map(Number);
  return [...heading.matchAll(/#(\d+)/g)].some((m) => recordNumbers.includes(Number(m[1])));
}

async function runDeleteLedger(argv, deps) {
  // #2546: gives wrap-up cleanup item 2 (ledger deletion) a verb — before
  // this, deleting the run's ledger file was a hand-run `rm`/Bash call with
  // no sanctioned CLI path. --run mirrors record-pr/spec-status's shape
  // (unambiguous-only resolution, explicit --run always wins); --ledger
  // overrides resolveLedgerPath's own run-dir-first/docs-plans-fallback
  // resolution for the rare case (2+ owned *-ledger.md candidates, or
  // ownership not computable) it can't disambiguate on its own. The
  // fallback only considers the docs/plans ledger this branch owns
  // (merge-base diff or untracked, #3566) — an inherited one is never
  // deleted from here. #3686: the not-found report names those inherited
  // ledgers (read-only, via describeRunLedgers) so "not found" says why.
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const {
    runDir, invalidRunArg, rest, worktreeLocalFallback, candidates,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity });
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  const ledgerArg = flagVal(rest, '--ledger');
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — ledger not deleted\n`);
  } else if (candidates) {
    deps.stdout(`${renderCandidateRefusal('delete-ledger', candidates, deps.env)}\nLedger not deleted.\n`);
  } else if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — ledger not deleted\n');
  } else {
    const { resolveLedgerPath, describeRunLedgers } = require('./lib/wrap-up/ledger-write');
    const runState = ctxLib.readRunState(runDir);
    const { worktree, holder } = runLedgerCheckout(runState, deps.cwd(), runDir);
    // A closed run is one whose checkout is its recorded `worktreeAtClose`.
    const closedRun = Boolean(runState && !runState.worktree && ctxLib.priorWorktree(runState));
    // `explicit` stays the typed value (resolveLedgerPath echoes it as candidates[0] and path, and a skill parses
    // the printed path); its fs calls join it onto cwd without normalizing, as a bare read would.
    const resolved = resolveLedgerPath({
      runDir,
      worktree,
      explicit: ledgerArg || null,
      env: deps.env,
      cwd: deps.cwd(),
    });
    // #4026: a report that leaves the ledger on disk logs its own SKIP line
    // (cleanup-procedures.md Item 2), only into an anchored run dir. A
    // failed append is one stderr line; stdout and the exit code stay as-is.
    // #5637: every outcome leaves exactly one `Cleanup item 2` line in this run's decisions.md; a run that
    // already has one (any status) gets none.
    const logItem2 = ({ status, text }) => {
      try {
        const { resolveTarget, formatEntry, appendEntry } = require('./lib/log-decision/append');
        const { hasItem2Line, ITEM2_STEP } = require('./lib/wrap-up/ledger-delete');
        const target = resolveTarget({ runDir, cwd: deps.cwd() });
        if (!target.ok) return;
        let existing = '';
        try { existing = fs.readFileSync(target.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        if (hasItem2Line(existing)) return;
        appendEntry({
          runDir: path.dirname(target.file),
          section: '/wrap-up',
          entry: formatEntry({
            status,
            now: Date.now(),
            step: status === 'SKIP' ? `${ITEM2_STEP} delete-ledger (skipped)` : `${ITEM2_STEP} delete-ledger`,
            text,
            reversibility: 'n/a',
          }),
        });
      } catch (e) {
        deps.stderr(`claude-tweaks: delete-ledger: decisions.md append failed (${e && e.message}) — hand-log the Item 2 ${status} line\n`);
      }
    };
    const logLeftOnDisk = (report) => logItem2({
      status: 'SKIP',
      text: `condition: delete-ledger reported ${report} → fallback: ledger left on disk, nothing committed for item 2`,
    });
    if (holder && !resolved.ok && resolved.reason === 'not-found') {
      // #5637: the closed run's checkout now belongs to another run that is not finished (no docs/plans ledger was
      // read from it); only the run directory's own ledger could be this run's, and there is none.
      await deps.stdout(`claude-tweaks: ledger kept — ${path.basename(runDir)}'s checkout is held by run ${holder}\n`);
      logItem2({ status: 'SKIP', text: `condition: this run's recorded checkout is held by run ${holder}, which is not finished → fallback: ledger kept` });
    } else if (!resolved.ok && resolved.reason === 'ambiguous') {
      await deps.stdout(`claude-tweaks: delete-ledger: ${resolved.candidates.length} candidate ledgers found, cannot pick one — pass --ledger <path> explicitly:\n${resolved.candidates.map((c) => `  ${c}`).join('\n')}\nLedger not deleted.\n`);
      logLeftOnDisk('ambiguous');
    } else if (!resolved.ok && resolved.reason === 'rejected') {
      await deps.stdout(`claude-tweaks: delete-ledger: --ledger ${resolved.candidates[0]} rejected (${resolved.detail}) — ledger not deleted\n`);
      logLeftOnDisk('rejected');
    } else if (!resolved.ok && resolved.reason === 'unattributable') {
      await deps.stdout(`claude-tweaks: delete-ledger: cannot attribute docs/plans ledgers to ${path.basename(runDir)} (${resolved.detail}) — pass --ledger <path> explicitly; ledger not deleted\n`);
      logLeftOnDisk('unattributable');
    } else if (!resolved.ok) {
      // #3686: with no --ledger, an inherited-only docs/plans set is named here.
      let inherited = '';
      if (!ledgerArg) {
        const { report, others } = describeRunLedgers({ runDir, worktree, env: deps.env });
        if (report === 'none' && others.length > 0) {
          inherited = ` — only inherited ledgers found: ${others.join(', ')}`;
        }
      }
      await deps.stdout(`claude-tweaks: delete-ledger: no ledger found for ${path.basename(runDir)}${inherited} — not found\n`);
      logItem2({ status: 'SKIP', text: 'condition: no ledger found for this run → fallback: nothing deleted' });
    } else {
      const { canonicalRealpath, lstatType } = require('./lib/path-guard');
      const source = resolveAgainst(deps.cwd(), resolved.path);
      const dest = path.join(runDir, 'ledger.md');
      let bytes = null;
      let readError = null;
      try { bytes = fs.readFileSync(source); } catch (e) { readError = e; }
      // An unreadable ledger (a directory included) is kept, never deleted unseen.
      const unreadable = readError !== null;
      const records = bytes === null ? [] : require('./lib/wrap-up/pack').ownRecordNumbers(runDir, worktree);
      const blocking = bytes === null
        ? 0
        : require('./lib/wrap-up/ledger-delete').blockingRows(bytes.toString('utf8'), { excludeRecords: records });
      const needsRealpaths = blocking > 0 || (closedRun && bytes !== null);
      const sourceReal = needsRealpaths ? canonicalRealpath(source) : null;
      const destReal = needsRealpaths ? canonicalRealpath(dest) : null;
      if (unreadable) {
        await deps.stdout(`claude-tweaks: delete-ledger: failed to delete ${resolved.path} (${readError.message})\n`);
        logLeftOnDisk('failed to delete');
      } else if (closedRun && !ledgerArg && bytes !== null && !(sourceReal !== null && sourceReal === destReal) && !ledgerNamesRun(path.basename(source), bytes.toString('utf8'), runDir, records)) {
        // #5637: a closed run acts only on a docs/plans ledger that names it; a reused checkout's branch owns another run's.
        await deps.stdout(`claude-tweaks: ledger kept ${resolved.path} — it does not name ${path.basename(runDir)}\n`);
        logItem2({ status: 'SKIP', text: `condition: the ledger does not name this run (its heading and filename cite no record of this run) → fallback: ledger kept` });
      } else if (blocking > 0 && sourceReal !== null && sourceReal === destReal) {
        await deps.stdout(`claude-tweaks: ledger kept ${resolved.path} — ${blocking} open row(s)\n`);
        logItem2({ status: 'SKIP', text: `condition: ${blocking} open row(s) in the run directory's own ledger → fallback: ledger kept` });
      } else if (blocking > 0) {
        let created = false;
        let failure = null;
        try {
          const fd = fs.openSync(dest, 'wx');
          created = true;
          try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
          fs.unlinkSync(source);
        } catch (e) {
          failure = e;
        }
        if (failure === null) {
          await deps.stdout(`claude-tweaks: relocated ledger ${resolved.path} to ${dest} — ${blocking} open row(s)\n`);
          logItem2({ status: 'AUTO', text: `relocated ledger ${resolved.path} to ${dest} — ${blocking} open row(s) kept in the run directory` });
        } else {
          // Only a destination this call created is removed, and only while the source is known to exist: with the
          // source gone, or its state unreadable, the destination may be the sole copy.
          if (created && !['missing', 'unreadable'].includes(lstatType(source).type)) { try { fs.rmSync(dest, { force: true }); } catch { /* best effort */ } }
          await deps.stdout(`claude-tweaks: delete-ledger: failed to relocate ${resolved.path} (${failure.message})\n`);
          logLeftOnDisk('failed to relocate');
        }
      } else {
        let failure = null;
        try { fs.unlinkSync(source); } catch (e) { failure = e; }
        if (failure === null) {
          await deps.stdout(`claude-tweaks: deleted ledger ${resolved.path}\n`);
          logItem2({ status: 'AUTO', text: `deleted ledger ${resolved.path}` });
        } else {
          await deps.stdout(`claude-tweaks: delete-ledger: failed to delete ${resolved.path} (${failure.message})\n`);
          logLeftOnDisk('failed to delete');
        }
      }
    }
  }
  return 0;
}

async function runResolveLedger(argv, deps) {
  // #3897: the read-only twin of delete-ledger — same run-arg resolution,
  // same refusals, but it only reports (describeRunLedgers) and never
  // touches a file. _shared/ledger-format.md's resolution rule cites this
  // verb instead of having a skill list docs/plans itself. stdout is
  // reserved for the report (its first line is what the rule reads), so the
  // fallback disclosure and every refusal go to stderr; exit stays 0.
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const {
    runDir, invalidRunArg, worktreeLocalFallback, candidates,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity });
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stderr);
  if (invalidRunArg) {
    deps.stderr(`claude-tweaks: --run path rejected: ${invalidRunArg} — ledger not resolved\n`);
  } else if (candidates) {
    deps.stderr(`${renderCandidateRefusal('resolve-ledger', candidates, deps.env)}\nLedger not resolved.\n`);
  } else if (!runDir) {
    deps.stderr('claude-tweaks: no pipeline run dir found — ledger not resolved\n');
  } else {
    const { describeRunLedgers, formatLedgerReport } = require('./lib/wrap-up/ledger-write');
    const { worktree } = runLedgerCheckout(ctxLib.readRunState(runDir), deps.cwd(), runDir);
    const text = formatLedgerReport(describeRunLedgers({ runDir, worktree, env: deps.env }));
    await deps.stdout(text);
  }
  return 0;
}

// #4439: the first token of `args` that is neither a `--*` flag nor a declared value flag's value —
// an unquoted multi-word value would otherwise be silently truncated to its first word.
function firstStrayArg(args) {
  for (let i = 0; i < args.length; i += 1) {
    if (!args[i].startsWith('--')) return args[i];
    if (VALUE_FLAGS.has(args[i])) i += 1;
  }
  return null;
}

// #4439: one ledger-row text value, from its argv flag or its `--*-file` twin (the file is how a value
// carrying `|`, a backtick or `$` reaches the row without shell quoting). A text-file usage error comes
// back as `usageError` (the verb exits 2 on it).
function ledgerRowText(args, flag, fileFlag, cwd) {
  const fromArgv = args.includes(flag);
  const fromFile = args.includes(fileFlag);
  const fail = (usageError) => ({ present: true, text: null, usageError });
  if (fromArgv && fromFile) return fail(`${flag} and ${fileFlag} cannot be combined`);
  if (!fromFile) return { present: fromArgv, text: fromArgv ? String(flagVal(args, flag) ?? '') : null, usageError: null };
  const file = flagVal(args, fileFlag);
  if (typeof file !== 'string' || file.trim() === '') return fail(`${fileFlag} needs a path`);
  let text;
  try {
    text = fs.readFileSync(resolveAgainst(cwd, file), 'utf8');
  } catch (err) {
    return fail(`${fileFlag} ${file} is unreadable (${err && err.code ? err.code : err && err.message})`);
  }
  let end = text.length;
  while (end > 0 && (text[end - 1] === '\n' || text[end - 1] === '\r')) end -= 1;
  text = text.slice(0, end);
  if (text.trim() === '') return fail(`${fileFlag} ${file} is empty`);
  if (/[\r\n]/.test(text)) return fail(`${fileFlag} ${file} holds more than one line — a ledger cell is one table line`);
  return { present: true, text, usageError: null };
}

async function runLedgerRow(argv, deps) {
  // #4439: the sanctioned writer for a plain open-items ledger row — append one (`--phase`/`--item`/
  // `--status`), or settle one by number (`--row`/`--status`/`--resolution`). stdout is exactly one JSON
  // line; every refusal is one stderr line, exit 1 and nothing written, except a text-file usage error
  // (exit 2). The status/Resolution rules and the locked write are stage-item/ledger.js's.
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const {
    runDir, invalidRunArg, rest, worktreeLocalFallback, explicit, candidates,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity });
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stderr);
  const fail = (text, code = 1) => {
    deps.stderr(`${text}\n`);
    return code;
  };
  const refuse = (reason, code = 1) => fail(`claude-tweaks: ledger-row: ${reason} — nothing written`, code);
  if (invalidRunArg) return fail(`claude-tweaks: --run path rejected: ${invalidRunArg} — nothing written`);
  if (candidates) return fail(`${renderCandidateRefusal('ledger-row', candidates, deps.env)}\nNothing written.`);
  if (!runDir) return fail('claude-tweaks: no pipeline run dir found — nothing written');
  const runState = ctxLib.readRunState(runDir);
  // Same write-time guard as record-pr's and spec-status's: an implicit resolution (only the env-var arm
  // can reach a foreign run) never writes against another session's run; an explicit --run bypasses it.
  if (!explicit && ctxLib.classifyOwnership(callerIdentity, runState) === 'foreign') {
    return refuse(`run ${path.basename(runDir)} was recorded by another session/worktree — refusing to write a ledger row against it without an explicit --run`);
  }
  const stray = firstStrayArg(rest);
  if (stray !== null) return refuse(`unexpected argument '${stray}' — quote a value that contains spaces, or pass it with --item-file/--resolution-file`);

  const item = ledgerRowText(rest, '--item', '--item-file', deps.cwd());
  const resolution = ledgerRowText(rest, '--resolution', '--resolution-file', deps.cwd());
  for (const source of [item, resolution]) {
    if (source.usageError) return refuse(source.usageError, 2);
  }

  const isBlank = (value) => typeof value !== 'string' || value.trim() === '';
  const status = flagVal(rest, '--status');
  const phase = flagVal(rest, '--phase');
  const ledgerArg = flagVal(rest, '--ledger');
  const settle = rest.includes('--row');
  const row = settle ? flagVal(rest, '--row') : null;
  if (isBlank(status)) return refuse('--status is required');
  if (rest.includes('--ledger') && isBlank(ledgerArg)) return refuse('--ledger needs a path');
  if (settle) {
    if (!/^\d+$/.test(row || '')) return refuse(`--row needs a row number, got '${row}'`);
    if (rest.includes('--phase') || item.present) return refuse('--row settles an existing row — it cannot be combined with --phase, --item or --item-file');
  } else {
    if (isBlank(phase)) return refuse('an append needs --phase');
    if (isBlank(item.text)) return refuse('an append needs --item or --item-file');
  }

  const { checkLedgerStatus, appendRow, settleRow } = require('./lib/stage-item/ledger');
  const { ownRecordNumbers } = require('./lib/wrap-up/pack');
  const { resolveLedgerPath } = require('./lib/wrap-up/ledger-write');
  const { worktree } = runLedgerCheckout(runState, deps.cwd(), runDir);
  const excludeRecords = ownRecordNumbers(runDir, worktree);
  // Only a `fixed` row matches its Resolution against the origin repo; unresolvable origin reads as null.
  let repo = null;
  if (status === 'fixed' && worktree) {
    try {
      const repoResolve = require('./lib/repo-resolve');
      // #4794: read the origin the gate's way (userinfo, port and scheme dropped), so the verdict never depends on the URL's spelling.
      repo = repoResolve.originSpecOf(repoResolve.originUrl(worktree, deps.env));
    } catch { repo = null; }
  }
  const verdict = checkLedgerStatus(status, resolution.text, { excludeRecords, repo, runDir });
  if (verdict.refusal) return refuse(verdict.refusal);
  if (settle && status !== 'observation' && isBlank(resolution.text)) {
    return refuse(`settling row #${row} to '${status}' needs --resolution or --resolution-file`);
  }

  const resolved = resolveLedgerPath({
    runDir, worktree, explicit: ledgerArg ? path.resolve(deps.cwd(), ledgerArg) : null, env: deps.env,
  });
  if (!resolved.ok) {
    const named = resolved.candidates.length > 0 ? `: ${resolved.candidates.join(', ')}` : '';
    // The hint names the flag the caller already passed for an explicit --ledger (rejected, not-found); it only helps an implicit resolution.
    const hint = ledgerArg ? '' : ' — pass --ledger <path> to name one';
    return refuse(`ledger ${resolved.reason}${resolved.detail ? ` (${resolved.detail})` : ''}${named}${hint}`);
  }

  let written;
  try {
    written = settle
      ? settleRow({
        runDir, ledgerPath: resolved.path, row, status, resolution: resolution.text, excludeRecords, env: deps.env,
      })
      : appendRow({
        runDir, ledgerPath: resolved.path, phase, item: item.text, status, resolution: resolution.text, env: deps.env,
      });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    return refuse(err && err.code === 'LOCK_TIMEOUT' ? `the ledger lock is held (LOCK_TIMEOUT: ${message}) — retry once` : message);
  }
  const result = {
    action: settle ? 'settled' : 'appended', row: written.number, status, ledger: resolved.path,
  };
  if (verdict.incompleteDeferral) result.incompleteDeferral = true;
  await deps.stdout(`${JSON.stringify(result)}\n`);
  return 0;
}

async function runTeardownRun(argv, deps) {
  const callerIdentity = { sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() };
  const { runDir, invalidRunArg, worktreeLocalFallback, candidates } = resolveRunArg(
    argv.slice(1), deps.cwd(), deps.env, { unambiguousOnly: true, callerIdentity },
  );
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  const mode = argv.includes('--merged') ? 'merged' : (argv.includes('--abandoned') ? 'abandoned' : null);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — run not torn down\n`);
  } else if (candidates) {
    deps.stdout(`${renderCandidateRefusal('teardown-run', candidates, deps.env)}\nRun not torn down.\n`);
  } else if (runDir) {
    const result = teardownRun(runDir, { mode, sessionId: deps.env.CLAUDE_CODE_SESSION_ID, cwd: deps.cwd() });
    deps.stdout(`claude-tweaks: teardown-run ${path.basename(runDir)}\n${result.lines.map((l) => `  ${l}`).join('\n')}\n`);
    if (result.closed) {
      try { await require('./lib/timing/at-close').writeTimingAtCloseSafe(runDir, { env: deps.env }); } catch (err) {
        try { require('./lib/log-decision/timing-skip').logTimingFailure(runDir, 'timing module failed to load', err); } catch { /* a failed trace line never fails the close */ }
      }
    }
  } else {
    deps.stdout('claude-tweaks: no pipeline run dir found — run not torn down\n');
  }
  return 0;
}

async function runArchiveRun(argv, deps) {
  const {
    archiveRunDir, archiveCommitLine, pinnedGit, readConsoleState, consoleResidue, consoleAckRemedy, rerunRemedies, listSpecDirs, listStagedItems, consoleReplacedByAutoMerge,
    TIEBREAK_COVERAGE_HINT, CANT_TELL_UNFILED_HINT, unfiledCantTellFindings,
  } = require('./lib/reconcile/archive-merged');
  const { NON_TERMINAL } = require('./lib/hooks/run-integrity');
  const { runDir, invalidRunArg, worktreeLocalFallback } = resolveRunArg(
    argv.slice(1), deps.cwd(), deps.env, { allowUninitialized: true },
  );
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — run not archived\n`);
    return 0;
  }
  if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — run not archived\n');
    return 0;
  }
  const state = ctxLib.readRunState(runDir);
  if (!state) {
    deps.stdout(
      `claude-tweaks: ${path.basename(runDir)} has no readable run-state.json — not archived; ` +
      'a state-less dir is reconcile\'s orphaned-mint sweep\'s job (archiveOrphanedMint, or archiveRunDir when it still holds tracked content — #2227), not this verb\'s\n',
    );
    return 0;
  }
  if (NON_TERMINAL.has(state.status)) {
    deps.stdout(
      `claude-tweaks: ${path.basename(runDir)} is ${state.status} — not archived; ` +
      'run close-run first (or let the owning session finish)\n',
    );
    return 0;
  }
  // #1130 AC4: same console gate decideArchiveCore enforces on the reconcile
  // path. A rendered-but-unanswered console (`unresolved`) always blocks.
  // 'none' is allowed in general — terminal status means close-run ran, i.e.
  // wrap-up's own flow (incl. the empty-console fast path) completed. #3668
  // narrows that: an auto-merge path renders no console and no human ever
  // sees its staged/ items, so a 'none' run whose decisions.md carries that
  // path's auto-merge line (the wrap-up short-circuit's, or the dispatch
  // bundle Auto-merge gate's, #3740) is refused while staged/ holds pending
  // items. Other 'none' runs that keep staged/ (in-terminal consoles,
  // fleet-approved closes, tidy --approve) still archive.
  const consoleState = readConsoleState(runDir);
  if (consoleState === 'unresolved') {
    deps.stdout('claude-tweaks: archival refused — console-unresolved (console.json rendered but not resolved; answer or resolve the console first)\n');
    return 0;
  }
  // #3949: a resolved console can still hold an item no human has reviewed.
  if (consoleState === 'residue') {
    // --ack skips an unparseable console, so an unreadable one's remedy is repairing the file.
    const { items, unreadable, names } = consoleResidue(runDir);
    const what = [];
    const remedies = [];
    if (items > 0) {
      what.push(`${items} unresolved item(s) no human has reviewed`);
      remedies.push(...rerunRemedies(runDir));
      remedies.push(consoleAckRemedy(runDir));
    }
    if (unreadable.length > 0) {
      what.push(`${unreadable.length} console.json file(s) could not be read`);
      remedies.push(`repair or remove ${unreadable.join(', ')}, then re-run archive-run`);
    }
    const unresolved = names.length > 0 ? ` — unresolved: ${names.join(', ')}` : '';
    deps.stdout(`claude-tweaks: archival refused — console-residue (${what.join(' and ')}; ${remedies.join('; ')})${unresolved}\n`);
    return 0;
  }
  if (consoleState === 'none' && consoleReplacedByAutoMerge(runDir)) {
    const pending = listStagedItems(runDir);
    if (pending.length) {
      deps.stdout(`claude-tweaks: archival refused — console-never-rendered-staged-pending (an auto-merge path — the wrap-up short-circuit or the dispatch bundle Auto-merge gate — rendered no console; pending: ${pending.join(', ')}) — apply or delete the pending staged/ items (and any spec-*/staged/), or write a resolved console.json, then re-run archive-run\n`);
      return 0;
    }
    // #4171: the same auto-merge shape drops a can't-tell finding no run ever filed.
    const unfiled = unfiledCantTellFindings(runDir);
    if (unfiled.length) {
      deps.stdout(`claude-tweaks: archival refused — cant-tell-unfiled (${unfiled.length} can't-tell finding(s) an auto-merge path never filed: ${unfiled.join(', ')}) — ${CANT_TELL_UNFILED_HINT.replaceAll('{run-dir}', () => runDir)}, then re-run archive-run\n`);
      return 0;
    }
  }
  // #3945: evaluated after the guards above. A findings artifact that is
  // present but unreadable/malformed is refused under its own reason, before
  // the per-id coverage gap is looked at.
  const tiebreakCoverage = require('./lib/tiebreak').checkRunTiebreakCoverage(runDir, listSpecDirs(runDir));
  const tiebreakHint = `${TIEBREAK_COVERAGE_HINT}, then re-run archive-run`;
  if (tiebreakCoverage.artifactValid === false) {
    deps.stdout(`claude-tweaks: archival refused — tiebreak-artifact-invalid (review-findings.json is present but unreadable or malformed) — ${tiebreakHint}\n`);
    return 0;
  }
  if (tiebreakCoverage.missing.length > 0) {
    deps.stdout(`claude-tweaks: archival refused — tiebreak-coverage-missing (${tiebreakCoverage.missing.length} listed finding(s) have no tiebreak verdict line: ${tiebreakCoverage.missing.join(', ')}) — ${tiebreakHint}\n`);
    return 0;
  }
  const mainRoot = wtDetect.mainCheckoutRoot(deps.cwd());
  if (!mainRoot) {
    deps.stdout('claude-tweaks: could not resolve the main checkout root — run not archived\n');
    return 0;
  }
  // #1452: a worktree-local-fallback resolved runDir has no anchored copy
  // under mainRoot (reportWorktreeLocalFallback's own message says so).
  // archiveRunDir's work/ move is a `git -C mainRoot mv <src> <dest>` —
  // src pointing at a path inside a *different* worktree's working tree is
  // structurally invisible to that git invocation (separate index, separate
  // working directory, same object store), so the mv deterministically
  // fails every time work/ is git-tracked (materialize.md: always, for any
  // real pipeline run). Detecting that in advance and refusing here with a
  // distinct, correctly-scoped message avoids running (and reporting) a
  // doomed git mv as if it were a genuine, actionable 'git-mv-failed' —
  // the transient condition self-resolves once this run's branch merges
  // and the content becomes reachable from mainRoot's own working tree.
  if (worktreeLocalFallback) {
    const hasTrackedWork = fs.existsSync(path.join(runDir, 'work'))
      || listSpecDirs(runDir).some((spec) => fs.existsSync(path.join(runDir, spec, 'work')));
    if (hasTrackedWork) {
      deps.stdout(
        `claude-tweaks: archival deferred — ${path.basename(runDir)}'s tracked work/ content lives only in ` +
        'this worktree, not yet reachable from the main checkout; `git mv` cannot move it across worktree ' +
        'boundaries. Merge this run\'s branch first — reconcile\'s routine sweep (or a direct archive-run from ' +
        'the main checkout, once merged) will archive it automatically.\n',
      );
      return 0;
    }
  }
  // Output below is informational human text. The one line a caller reads is
  // the success line `claude-tweaks: archived {run-id}` (skills/tidy/SKILL.md
  // and skills/release/SKILL.md key on it); the "moved:" and "committed" lines
  // are informational only, and any added line must leave that one intact
  // (skills/flow/multispec-review-console.md's parent-dir archival is a
  // future caller of this verb, not a consumer of this stdout format).
  // The "moved:" lines are read from archiveRunDir's own movedEntries
  // return value — never a hardcoded guess at the run dir's shape, which
  // is the exact fixed-list drift this whole record eliminates.
  // Every git child of the archival and of the committed line starts with deps.env (#5375).
  const result = archiveRunDir(mainRoot, runDir, { env: deps.env });
  const git = pinnedGit(deps.env);
  if (!result.ok) {
    // #1982: every refusal reason carries its own recovery `hint`
    // (co-located with the detector in archive-merged.js's `refusal()`
    // constructor) — this branch is now a generic reader of `reason`/
    // `hint`, never a string match against a specific reason code.
    const hintSuffix = typeof result.hint === 'string' && result.hint.length ? ` — ${result.hint}` : '';
    deps.stdout(`claude-tweaks: archival refused — ${result.reason}${hintSuffix}\n`);
    // #3721: a refusal after the archive commit landed still reports that commit.
    if (result.commit) deps.stdout(`${archiveCommitLine(mainRoot, result.commit, git)}\n`);
    return 0;
  }
  for (const name of result.movedEntries) {
    deps.stdout(`moved: ${name}\n`);
  }
  deps.stdout(`claude-tweaks: archived ${path.basename(runDir)}\n`);
  if (result.commit) deps.stdout(`${archiveCommitLine(mainRoot, result.commit, git)}\n`);
  return 0;
}

async function runResolveConsole(argv, deps) {
  // #2568: --run is required, no implicit "newest non-terminal run"
  // fallback — same discipline record-worktree already enforces (a
  // guessed run dir here could resolve/execute a DIFFERENT console than
  // the one the calling session actually answered).
  const {
    runDir, invalidRunArg, worktreeLocalFallback, explicit,
  } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env);
  if (!explicit) {
    deps.stdout(`claude-tweaks: ${USAGE['resolve-console']} — --run is required, console not resolved\n`);
    return 1;
  }
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — console not resolved\n`);
    return 1;
  }
  if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — console not resolved\n');
    return 1;
  }
  const splitIds = (raw) => (raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : []);
  const approve = splitIds(flagVal(argv.slice(1), '--approve'));
  const decline = splitIds(flagVal(argv.slice(1), '--decline'));
  const reverseFailed = splitIds(flagVal(argv.slice(1), '--reverse-failed'));
  const filingFailed = splitIds(flagVal(argv.slice(1), '--filing-failed'));
  const digested = splitIds(flagVal(argv.slice(1), '--digested'));

  const mainRoot = wtDetect.mainCheckoutRoot(deps.cwd()) || deps.cwd();
  const execFileAsync = promisify(execFile);
  const RESOLVE_CONSOLE_GH_TIMEOUT_MS = 15000;
  const { ghOptions, injectedGhDeps } = require('./lib/repo-resolve');
  const consoleDeps = {
    now: () => Date.now(),
    writeFile: (p, content) => fs.writeFileSync(p, content),
    gh: async (args) => {
      const { stdout } = await execFileAsync('gh', args, ghOptions(args, {
        cwd: mainRoot, env: deps.env, encoding: 'utf8', timeout: RESOLVE_CONSOLE_GH_TIMEOUT_MS, windowsHide: true,
      }, injectedGhDeps({ env: deps.env, stderr: deps.stderr })));
      return stdout;
    },
  };
  const { resolveConsoleExecution, renderExecutedLines } = require('./lib/reconcile/console-execute');
  const result = await resolveConsoleExecution(runDir, {
    approve, decline, reverseFailed, filingFailed, digested,
  }, consoleDeps);
  if (result.status === 'executed') {
    deps.stdout(renderExecutedLines(result, path.basename(runDir)));
    return 0;
  }
  if (result.status === 'noop') {
    deps.stdout(`claude-tweaks: console already ${result.reason === 'claimed' ? 'claimed by another execution' : 'resolved'} for ${path.basename(runDir)} — nothing written\n`);
    return 0;
  }
  if (result.reason === 'unknown-item-ids') {
    deps.stdout(`claude-tweaks: unknown item id(s) ${result.ids.join(', ')} — no matching console-item row found, console not resolved\n`);
    return 1;
  }
  if (result.reason === 'not-ruling-items') {
    deps.stdout(`claude-tweaks: --reverse-failed id(s) ${result.ids.join(', ')} are not sdd-ruling items (no isRulingRow flag), console not resolved\n`);
    return 1;
  }
  if (result.reason === 'not-finding-items') {
    const flag = result.flag || '--filing-failed';
    deps.stdout(`claude-tweaks: ${flag} id(s) ${result.ids.join(', ')} are ${flag === '--digested' ? 'not finding rows (no findingItem)' : 'neither finding rows nor sdd-ruling rows (no findingItem, no isRulingRow flag)'}, console not resolved\n`);
    return 1;
  }
  if (result.reason === 'conflicting-failure-ids') {
    deps.stdout(`claude-tweaks: id(s) ${result.ids.join(', ')} named in both ${result.flag || '--reverse-failed'} and --filing-failed, console not resolved\n`);
    return 1;
  }
  deps.stdout(`claude-tweaks: console resolution failed for ${path.basename(runDir)} — ${result.reason}${result.error ? `: ${result.error}` : ''}\n`);
  return 1;
}

async function runCheckResumeFreshness(argv, deps) {
  // Read-only: never writes run-state.json. Skills call this immediately
  // before any of the three resume paths' safe-to-resume ruling
  // (skills/_shared/run-resume-freshness.md).
  const { runDir, invalidRunArg, worktreeLocalFallback } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env);
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — resume freshness not checked\n`);
    return 0;
  }
  if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — resume freshness not checked\n');
    return 0;
  }
  const result = resumeFreshness.checkResumeFreshness(runDir, {
    sessionId: deps.env.CLAUDE_CODE_SESSION_ID,
  });
  const runId = path.basename(runDir);
  if (result.safe) {
    deps.stdout(`claude-tweaks: resume freshness OK for ${runId} (${result.verdict})\n`);
  } else {
    deps.stdout(`claude-tweaks: resume freshness BLOCKED for ${runId} — run appears actively owned (${result.reason})\n`);
  }
  return 0;
}

async function runCheckStagedInventory(argv, deps) {
  // Read-only, non-blocking companion to check-resume-freshness: reports
  // whether decisions.md's STAGED entries all have a backing staged/
  // file, but never gates a resume (#1269).
  const { runDir, invalidRunArg, worktreeLocalFallback } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env);
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — staged inventory not checked\n`);
    return 0;
  }
  if (!runDir) {
    deps.stdout('claude-tweaks: no pipeline run dir found — staged inventory not checked\n');
    return 0;
  }
  const result = stagedInventory.checkStagedInventory(runDir);
  const runId = path.basename(runDir);
  if (result.missing.length === 0) {
    deps.stdout(`claude-tweaks: staged inventory OK for ${runId} (${result.checked} STAGED entries)\n`);
  } else {
    deps.stdout(`claude-tweaks: staged inventory MISMATCH for ${runId} — ${result.missing.length} of ${result.checked} STAGED entries missing from staged/: ${result.missing.join(', ')}\n`);
  }
  return 0;
}

async function runCheckSessionResidue(argv, deps) {
  // #2736: read-only companion to session-start.js's own advisory banners
  // (session-residue.js is the shared detection both call into) — wrap-up's
  // Review Console runs this to re-check, at render time, whether any
  // residue flagged at this session's start is still unresolved, so a long
  // session doesn't rely on that one-time SessionStart notice for its whole
  // duration. `--run`, when given, excludes that run dir from both lists —
  // a wrap-up console must never report its own in-flight run as residue.
  const { runDir, invalidRunArg, worktreeLocalFallback } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env);
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stdout);
  if (invalidRunArg) {
    deps.stdout(`claude-tweaks: --run path rejected: ${invalidRunArg} — session residue not checked\n`);
    return 0;
  }
  const root = pluginRoot(deps.env);
  const staleEntries = sessionResidue.collectStaleRuns(deps.cwd(), { exclude: runDir, pluginRoot: root, env: deps.env });
  const approvableEntries = sessionResidue.collectApprovableStandalone(deps.cwd(), { exclude: runDir });
  const { runs: consoleEntries, more: moreConsoles } = sessionResidue.scanUnresolvedConsoles(deps.cwd(), { exclude: runDir, pluginRoot: root });
  if (!staleEntries.length && !approvableEntries.length && !consoleEntries.length) {
    deps.stdout('claude-tweaks: no pending residue from session start\n');
    return 0;
  }
  // Each line names the item; the resolution command follows on its own
  // line right after — an ordinary stale entry's own line carries no
  // command of its own (only a shipped-unclosed or pass-re-entry line embeds one), so
  // this mirrors session-start.js's own banner trailer rather than
  // leaving that category's rows without a pointer.
  const blocks = [];
  if (staleEntries.length) {
    blocks.push(
      `${staleEntries.map((e) => e.line).join('\n')}\n` +
        `  resolve with: the command on each run's line (its session is gone), or close one you decide is abandoned with: node "${root}/bin/hooks.js" close-run --run <dir>`,
    );
  }
  if (approvableEntries.length) {
    blocks.push(approvableEntries.map((e) => e.line).join('\n'));
  }
  if (consoleEntries.length) {
    const lines = consoleEntries.flatMap((e) => e.lines);
    if (moreConsoles) lines.push(sessionResidue.CONSOLE_OVERFLOW_LINE);
    lines.push(sessionResidue.consoleAckAllLine(root));
    blocks.push(lines.join('\n'));
  }
  deps.stdout(
    `claude-tweaks: pending residue from session start still unresolved:\n${blocks.join('\n')}\n`,
  );
  return 0;
}

async function runCheckPassReentry(argv, deps) {
  // #3553: prints consolidated-pass.js's checkPassReentry verdict for
  // flow/multispec-review-console.md's re-entry step. Unlike its sibling
  // check-* verbs this exits 1 on refusal (nothing on stdout): that caller
  // treats a non-zero exit or non-JSON stdout as a stop, so a refused --run
  // must never read as a verdict.
  const { runDir, invalidRunArg, worktreeLocalFallback, explicit } = resolveRunArg(argv.slice(1), deps.cwd(), deps.env);
  if (!explicit) {
    deps.stderr('claude-tweaks: check-pass-reentry requires --run — pass re-entry not checked\n');
    return 1;
  }
  if (invalidRunArg) {
    deps.stderr(`claude-tweaks: --run path rejected: ${invalidRunArg} — pass re-entry not checked\n`);
    return 1;
  }
  // Disclosure goes to stderr: stdout is reserved for the verdict JSON alone.
  reportWorktreeLocalFallback(runDir, worktreeLocalFallback, deps.stderr);
  const verdict = require('./lib/flow/consolidated-pass').checkPassReentry(runDir, {
    online: argv.slice(1).includes('--online'),
    sessionId: deps.env.CLAUDE_CODE_SESSION_ID,
  });
  await deps.stdout(`${JSON.stringify(verdict)}\n`);
  return 0;
}

async function runCheckSiblingSessions(argv, deps) {
  // [IL-107]: before claiming a record, enumerate live worktrees and their
  // lock-owning pids — branches/claims/labels alone stayed silent while a
  // sibling session sat eleven commits deep in an unpushed worktree — and
  // also read the claims registry for a live claim held by another session
  // (a sibling on another machine, whose worktree lock this host cannot
  // see). This fails OPEN by construction: an unresolvable --record, an
  // unparseable lock, a dead pid, or a claim read failure (offline, auth,
  // unresolved repo slug, unreadable blob) all read as "no conflict", never
  // as a block with no way forward (see sibling-sessions.js's own header
  // comment).
  const args = argv.slice(1);
  const flagIdx = args.indexOf('--record');
  const recordRef = flagIdx !== -1 ? args[flagIdx + 1] : null;
  if (!recordRef) {
    deps.stdout('claude-tweaks: --record <id-or-slug> is required — sibling-session check not run\n');
    return 0;
  }
  const match = siblingSessions.findConflictingSession(recordRef, { cwd: deps.cwd(), env: deps.env, sessionId: deps.env.CLAUDE_CODE_SESSION_ID });
  if (match) {
    deps.stdout(
      `claude-tweaks: sibling session may already hold record ${recordRef} — ` +
      `worktree ${match.path} (branch ${match.branch || '(none)'}, pid ${match.pid}) is in use by a live session; ` +
      `verify before claiming\n`,
    );
    return 0;
  }
  // The worktree lock above sees only local siblings; the live claim is the
  // remote-facing half (another machine, the cloud, no worktree yet).
  const claim = siblingSessions.findLiveClaim(recordRef, { cwd: deps.cwd(), env: deps.env, sessionId: deps.env.CLAUDE_CODE_SESSION_ID });
  if (claim) {
    deps.stdout(
      `claude-tweaks: sibling session may already hold record ${recordRef} — ` +
      `live claim by run ${claim.runId || '(unknown)'} (session ${claim.sessionId || '(unknown)'}, ` +
      `host ${claim.host || '(unknown)'}, claimed ${claim.claimedAt || '(unknown)'}); ` +
      `verify before claiming\n`,
    );
  } else {
    deps.stdout(`claude-tweaks: no sibling-session conflict found for record ${recordRef}\n`);
  }
  return 0;
}

async function runReconcile(argv, deps) {
  // Thin wrapper over bin/lib/reconcile's one exported entry point —
  // session-start.js calls reconcile() the same way, in-process (#408),
  // so both surfaces are guaranteed to behave identically by construction
  // rather than by a parity test re-deriving the same logic twice.
  const args = argv.slice(1);
  // #1558: --mcp-reachable asserts the CALLER (an agent, inside its own
  // turn) has already confirmed GitHub reachability via its own MCP probe
  // (mcp-transport.md's Preflight probe) — same contract as
  // resolve-policy.js's own --mcp-reachable flag. Forwards into
  // reconcile()'s integration-model resolution so a gh-absent-but-MCP-
  // reachable sandbox doesn't silently downgrade to local-merge.
  // #1543: --checks narrows the sweep to a caller-chosen subset of
  // ALL_CHECKS (a full sweep dominated by remote-prune's --prune all-refs
  // fetch is what tripped the harness's default command timeout twice per
  // dispatch firing) — a thin pass-through to reconcile()'s existing
  // `opts.checks` seam (already used internally, e.g. reconcile-summary's
  // own `checks: ['mirror']` call). A missing/empty/all-whitespace value
  // yields `undefined`, and reconcile() itself already falls back to
  // ALL_CHECKS on any non-array or empty array — no validation needed here
  // beyond producing that safe shape.
  const checksRaw = flagVal(args, '--checks');
  const checksList = typeof checksRaw === 'string'
    ? checksRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const opts = {
    dryRun: args.includes('--dry-run'),
    cwd: deps.cwd(),
    // Reaches the no-repo/no-remote gate, the model resolve, the gh preflight, the shared fetch and the fast checks (mirror, red-tip, console); the checks outside that set still inherit process.env (#5606).
    env: deps.env,
    mcpReachable: args.includes('--mcp-reachable'),
    // Unscoped: run everything except the janitorial checks deferred to the
    // background pass (#4032); FAST_CHECKS stays inside the inline set, so the
    // freshness stamp below is still truthful.
    // Filled inside the try below for the unscoped call, so a module-load
    // failure still reaches the reconcile-threw fallback (#4032).
    checks: checksList.length ? checksList : undefined,
    // An explicit --checks subset is the caller naming which checks must
    // run (plus any prerequisite reconcile() adds, #3630) — don't let the
    // SessionStart hot-path time ceiling (#820 D4) skip them; an unscoped
    // pass keeps the default ceiling (#3026).
    budgetMs: checksList.length ? Infinity : undefined,
    // An explicit subset cannot claim the whole fast pass ran, so it must
    // not stamp the shared freshness key — otherwise the next SessionStart
    // inside the TTL skips its red-tip/console checks (the #644 hazard,
    // same opt-out reconcile-summary already uses; #3026 ledger follow-up).
    skipCacheStamp: checksList.length ? true : undefined,
  };
  const jsonOut = args.includes('--json');
  let out;
  // Everything that can throw on the way to the JSON — the module load, the
  // unscoped inline-set derivation, reconcile() itself and the deferral
  // post-processing — sits in this one try, so dispatch's parser always gets a
  // JSON document (the reconcile-threw fallback) rather than a bare stack.
  try {
    const reconcileLib = require('./lib/reconcile');
    if (!checksList.length) {
      opts.checks = reconcileLib.ALL_CHECKS.filter((c) => !CLI_DEFERRED_CHECKS.includes(c));
    }
    out = await reconcileLib.reconcile(opts);
    if (!checksList.length) {
      // #4032: report the deferral, and hand the deferred checks to the
      // detached background pass (TTL-gated by its own status file) — but only
      // when this pass converged: a no-repo/no-remote/local-merge/preflight/
      // threw result already says why nothing ran (reconcile's
      // NOT_CONVERGED_REASONS), and a dry run must never spawn a mutating
      // child. A report-only skip (e.g. non-canonical-run-dir) does not count.
      const { NOT_CONVERGED_REASONS } = reconcileLib;
      const skippedIn = out.skipped || [];
      const converged = !skippedIn.some((s) => s && NOT_CONVERGED_REASONS.has(s.reason));
      let background = { checks: CLI_DEFERRED_CHECKS, spawned: false, reason: 'not-converged' };
      if (converged) {
        out.skipped = [...skippedIn, { check: CLI_DEFERRED_CHECKS.join(','), reason: 'deferred-to-background' }];
        background = { checks: CLI_DEFERRED_CHECKS, spawned: false, reason: 'dry-run' };
        if (!opts.dryRun) {
          const cwd = deps.cwd();
          const r = require('./lib/reconcile/background-spawn').spawnBackgroundIfStale({
            root: wtDetect.mainCheckoutRoot(cwd),
            cwd,
            sessionId: deps.env.CLAUDE_CODE_SESSION_ID || undefined,
            spawn: deps.spawn,
            env: deps.env,
          });
          background = { checks: CLI_DEFERRED_CHECKS, spawned: r.spawned, reason: r.reason };
        }
      } else {
        // A gh-preflight failure skipped the inline gh-dependent checks; the
        // three deferred ones never got the chance to run either, so keep
        // them accounted for in `skipped` under the same reason, as before
        // the deferral. Every other not-converged reason already says "all".
        const pf = skippedIn.find((s) => s && typeof s.reason === 'string' && s.reason.startsWith('preflight-'));
        if (pf) out.skipped = [...skippedIn, { check: CLI_DEFERRED_CHECKS.join(','), reason: pf.reason }];
      }
      out.background = background;
    }
  } catch {
    out = { mirror: null, redTip: null, worktrees: null, claims: null, postMerge: null, runs: null, branches: null, remoteBranches: null, ledgerResidue: null, planRefs: null, console: null, residuePlan: null, residueErrors: null, hollowMerges: null, runDispositions: null, skipped: [{ check: 'all', reason: 'reconcile-threw' }], timings: null };
    if (!checksList.length) out.background = { checks: CLI_DEFERRED_CHECKS, spawned: false, reason: 'not-converged' };
  }
  if (jsonOut) {
    // The full per-item census, not #638's compact summary: no key a JSON
    // consumer already reads (dispatch/tidy reading `console.ready` off this)
    // moved. #4032 only ADDED keys — `timings` always, `background` on an
    // unscoped call.
    deps.stdout(JSON.stringify(out) + '\n');
  } else {
    // New default (#638): a compact human-readable summary instead of the
    // full per-item census — see format-summary.js for the aggregation.
    deps.stdout(require('./lib/reconcile/format-summary').formatSummary(out) + '\n');
  }
  return 0;
}

async function runReconcileSummary(argv, deps) {
  // #644 Deliverable 3 — the plain one-line residue summary
  // `/claude-tweaks:flow`'s closing report shells out for. Composed
  // without re-running the background checks (release/post-merge/archive/
  // archive-branches/remote-prune/ledger-residue/plan-refs/reap already ran off the hot path via
  // `reconcile-background`, most recently under `session-start.js`) —
  // this reads that persisted `summary.archived` count plus the residue
  // cache both `archive`/`reap` already maintain (Deliverable 2), and
  // runs only the cheap, git-only `mirror` check fresh (mirror-ff.js
  // never shells to `gh` — see index.js's own preflight comment on why
  // it's excluded from the gh-health gate), since mirror's own RESULT
  // never persists anywhere (it only ever runs inline at SessionStart —
  // see that file's FAST_CHECKS comment). The call itself still reaches
  // reconcile()'s end-of-pass freshness stamp, though, which is a
  // DIFFERENT persistence path this call must opt out of — see
  // `skipCacheStamp` below.
  const cwd = deps.cwd();
  const root = wtDetect.mainCheckoutRoot(cwd) || cwd;
  const statusPath = path.join(root, '.claude-tweaks', require('./lib/reconcile/background-spawn').STATUS_FILENAME);
  let archivedCount = 0;
  try {
    const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    archivedCount = (status.summary && typeof status.summary.archived === 'number') ? status.summary.archived : 0;
  } catch { /* no background pass has completed yet — 0 archived is accurate */ }

  let mirror = null;
  try {
    // skipCacheStamp: true — this narrow mirror-only probe must not stamp
    // the shared reconcile-cache.json `lastRunAt` session-start.js's own
    // FAST_CHECKS call gates its `skipIfFresh` freshness check on; doing
    // so would make the next SessionStart within DEFAULT_TTL_MS believe
    // its own mirror/red-tip/console pass already ran and skip it,
    // silently suppressing red-tip's CI-failure surfacing after every
    // successful `/claude-tweaks:flow` completion (see index.js's own
    // comment on this option).
    const mirrorResult = await require('./lib/reconcile').reconcile({ cwd, checks: ['mirror'], skipCacheStamp: true });
    mirror = mirrorResult.mirror;
  } catch { /* best-effort — mirror shows n/a rather than blocking this summary */ }

  const { formatReconcileSummary } = require('./lib/reconcile/residue-summary');
  deps.stdout(formatReconcileSummary(root, { archivedCount, mirror }) + '\n');
  return 0;
}

async function runReconcileBackground(argv, deps) {
  // Detached-process counterpart to the `reconcile` subcommand above:
  // session-start.js's fast path spawns this (see that file's own header
  // comment on the fast/background split, #820 D8) to run only the
  // write-only janitorial checks off the hot path. Never a session-
  // blocking failure — this process is detached (spawn'd with
  // `detached: true, stdio: 'ignore'` and unref'd) and nothing reads its
  // exit code or stdout, so every path below returns 0 and best-effort
  // swallows its own errors rather than surfacing them anywhere. A throw
  // outside those catches (a require, the lock acquire, its finally release)
  // exits 1 per #4932, equally unread.
  const cwd = deps.cwd();
  const { reconcile } = require('./lib/reconcile');
  const { mainCheckoutRoot } = require('./lib/hooks/worktree-detect');
  const { isFresh } = require('./lib/reconcile/cache');
  const { BACKGROUND_BUDGET_MS } = require('./lib/reconcile/budget');
  const { STATUS_FILENAME } = require('./lib/reconcile/background-spawn');
  const { QUIET_SKIP_REASONS } = require('./lib/hooks/worktree-reap');
  const { QUIET_SKIP_REASONS: LEDGER_RESIDUE_QUIET_SKIP_REASONS } = require('./lib/reconcile/ledger-residue');
  const { latestResidueError } = require('./lib/reconcile/residue-summary');
  const root = mainCheckoutRoot(cwd) || cwd;
  // #1687: session-start.js's spawn site now threads the spawning session's
  // id into this dedicated env var (never `CLAUDE_CODE_SESSION_ID` — see
  // that file's own comment on why). `|| undefined` rather than `|| null`
  // matches reconcile()'s own opts contract (`sessionId?: string`) and lets
  // archiveMerged's destructuring default apply the same way an omitted key
  // would. Absent (no spawning session id was ever known) leaves this
  // exactly as unresolvable as before this fix — the other two gates
  // (the run-liveness verdict with its 24h dead / 72h unknown floors, and
  // shipped-unclosed evidence) still govern alone.
  const sessionId = deps.env.CLAUDE_TWEAKS_SESSION_ID || undefined;
  const statusPath = path.join(root, '.claude-tweaks', STATUS_FILENAME);

  // Freshness is decided from THIS status file's own `completedAt` —
  // deliberately NOT reconcile()'s shared reconcile-cache.json `lastRunAt`
  // stamp. That stamp fires unconditionally at the end of ANY
  // fully-completed pr-first pass regardless of which `checks` subset ran,
  // so session-start.js's own FAST_CHECKS call (mirror/red-tip/console)
  // also stamps it moments before this process starts — reusing it here
  // would make this process (and the spawn-gate that decided to launch it)
  // see a false "fresh" from a pass that never touched
  // release/post-merge/archive/archive-branches/remote-prune/ledger-residue/plan-refs/reap, and the
  // background checks would never run. Caught by task review against a
  // real pr-first remote (#820 Task 10 fix-up); reconcile()'s own
  // lastRunAt/cache.js contract is untouched by this fix.
  let existingStatus = null;
  try { existingStatus = JSON.parse(fs.readFileSync(statusPath, 'utf8')); } catch { /* none yet */ }
  const alreadyFresh = isFresh(
    { lastRunAt: existingStatus && typeof existingStatus.completedAt === 'number' ? existingStatus.completedAt : null },
    Date.now(),
  );
  if (alreadyFresh) {
    // A very recent background pass already ran — do nothing, not even a
    // status-file touch (surfaced/completedAt are left exactly as they
    // are), since nothing new happened. Same stdout line as a completed
    // run: nothing reads this detached process's stdout or exit code, so
    // there is no caller to distinguish the two for.
    deps.stdout('claude-tweaks: reconcile-background complete\n');
    return 0;
  }

  // Mutex — session-start.js's spawn-decision TTL gate is best-effort, not
  // a lock, and can still let two sessions starting within the same short
  // window each spawn a background pass (review finding). Only one
  // process may actually run reconcile() at a time; a losing process does
  // nothing, not even a status-file touch — the winner's write already
  // covers this window and a losing process has nothing new to report.
  const { acquireBackgroundLock, releaseBackgroundLock } = require('./lib/reconcile/background-lock');
  const lock = acquireBackgroundLock(root);
  if (!lock) {
    deps.stdout('claude-tweaks: reconcile-background complete (already running)\n');
    return 0;
  }

  let summary = {};
  try {
    const r = await reconcile({ cwd, checks: BACKGROUND_CHECKS, sessionId, budgetMs: BACKGROUND_BUDGET_MS });
    const {
      classifyEntry, isFailedRun, failedRecordNumbers, parentsLeftOpen, stepSkipsOf, supersededChanges,
    } = require('./lib/reconcile/post-merge');
    const postMergeEntries = r.postMerge || [];
    const failedRanEntries = postMergeEntries.filter(isFailedRun);
    const parentsClosedBy = (counts) => postMergeEntries
      .filter(counts)
      .reduce((n, e) => n + (Number.isInteger(e.parentsClosed) ? e.parentsClosed : 0), 0);
    summary = {
      released: (r.claims || []).filter((c) => c.action === 'released').length,
      // Merged runs whose Steps 4.0/4.0b this pass ran late (#4599) and the parents it closed below
      // the oversight floor: the background pass is the only place those closes happen unattended,
      // so without a count the next SessionStart would never mention one.
      postMergeRan: postMergeEntries.filter((e) => e.action === 'ran' && classifyEntry(e).verdict === 'clean').length,
      // Runs whose steps did not complete cleanly, judged by post-merge.js's classifyEntry (#4897): Step 4.0
      // failed (non-zero exit, an unread base, or a non-clean word such as close-failed), Step 4.0b
      // reported a parent failure, or the check threw (no marker, and the run is not deferred). They are never
      // counted as ran. A failed Step 4.0 with no closing set skips Step 4.0b, so that parent waits for tidy's
      // backstop; with a closing set Step 4.0b still runs and the parent stays open only if a record is unsettled.
      postMergeFailed: failedRanEntries.length + postMergeEntries.filter((e) => e.reason === 'error').length,
      // The record numbers those failed runs name (Step 4.0's four lists, carried on a loop entry whose Step 4.0
      // printed a non-clean word), sorted and unique; empty when no failed run carried any.
      postMergeFailedRecords: failedRecordNumbers(postMergeEntries),
      // A failed run's Step 4.0 could not append a decisions.md line, so SessionStart must not point there.
      postMergeFailedLogMissing: failedRanEntries.some((e) => e.logFailed === true),
      // Two disjoint counts, so SessionStart credits each close once and does no arithmetic: the parents
      // closed by runs that wrote their marker, and those closed by runs whose marker write failed
      // (closed on GitHub all the same, only the decisions.md marker is missing). A Step 4.0b tail that threw
      // (`reason: 'error'`) wrote no marker either, so its `parentsClosed` is counted with the unmarked ones; an
      // `error` entry thrown before Step 4.0b carries none, which parentsClosedBy treats as 0. A holder whose
      // claim another pass took over (#4797) is in neither count (it is an `in-flight` skip, not `ran` or
      // `marker-write-failed`/`error`): the successor owns the marker, so the "marker could not be written"
      // line would be false for it. Its GitHub changes travel in `postMergeSuperseded` below.
      postMergeParentsClosed: parentsClosedBy((e) => e.action === 'ran'),
      postMergeUnmarkedParentsClosed: parentsClosedBy((e) => e.reason === 'marker-write-failed' || e.reason === 'error'),
      // The parents Step 4.0b left open and its step-wide skips (#4798): both read every entry carrying
      // `parentFailures` / `stepSkips`, a `marker-write-failed` one included (Q5; that run is in no count above)
      // and an `error` one thrown after Step 4.0b, each element's raw `reason` quoted and its `detail` dropped.
      postMergeParentsLeftOpen: parentsLeftOpen(postMergeEntries),
      postMergeStepSkips: stepSkipsOf(postMergeEntries),
      // What a holder whose claim another pass took over had already changed on GitHub before it stopped
      // (#4797): [{ pr, parentsClosed?, recordsReopened?, recordsClosed? }], empty when none did.
      postMergeSuperseded: supersededChanges(postMergeEntries),
      archived: (r.runs || []).filter((x) => x.action === 'archived').length,
      archivedBranches: (r.branches || []).filter((b) => b.kind === 'branch' && (b.action === 'delete' || b.action === 'tag-and-delete')).length,
      prunedRemote: (r.remoteBranches || []).filter((b) => b.action === 'delete').length,
      // Closed records' plan refs deleted on origin (#6055) — a shared-state push, so surfaced like prunedRemote.
      planRefsDeleted: (r.planRefs || []).filter((e) => e.action === 'delete').length,
      // A persistent delete failure (no push rights, a protected ref) would otherwise retry silently every pass.
      planRefsDeleteFailed: (r.planRefs || []).filter((e) => e.reason === 'delete-failed').length,
      // Distinct removal PRs opened this pass (#3812) — at most one today.
      ledgerResiduePrOpened: new Set((r.ledgerResidue || []).filter((e) => e.action === 'pr-opened').map((e) => e.prNumber)).size,
      // Residue ledgers left on the integration branch and why, minus the
      // expected/transient reasons ledger-residue.js keeps quiet.
      notableLedgerResidue: (r.ledgerResidue || [])
        .filter((e) => e.action === 'skip' && !LEDGER_RESIDUE_QUIET_SKIP_REASONS.has(e.reason))
        .map((e) => (e.prNumber !== undefined ? { path: e.path, reason: e.reason, prNumber: e.prNumber } : { path: e.path, reason: e.reason })),
      reaped: (r.worktrees || []).filter((w) => w.action === 'reaped').length,
      // Individually-named worktrees left in place and why — a more
      // granular signal than the check-level `skipped` array below.
      // Restores the pre-#820-D8 inline block's diagnostic, filtered the
      // same way that block filtered it (routine/expected skip reasons
      // stay quiet — see worktree-reap.js's QUIET_SKIP_REASONS).
      notableWorktrees: (r.worktrees || [])
        .filter((w) => w.action === 'skipped' && !QUIET_SKIP_REASONS.has(w.reason))
        .map((w) => ({ path: w.path, reason: w.reason })),
      // Swallowed escalate/resolve failures this pass saw (#4180): a count plus the latest one — the
      // prune half exists only in this pass's in-memory result, so this file is its one durable trace.
      // Prune failures carry `at: null` (this pass), so they rank newest.
      // Runs held because their PR merged while the run was in flight (#6143): the only durable trace a
      // detached pass leaves, so the next SessionStart can name each one.
      hollowMerges: (r.hollowMerges || []).map((e) => ({ runId: e.runId, pr: e.pr, reason: e.reason, ...(e.phase ? { phase: e.phase } : {}) })),
      residueErrors: (r.residueErrors || []).length,
      lastResidueError: latestResidueError(r.residueErrors),
      skipped: r.skipped || [],
    };
  } catch (e) {
    // The reason rides in the status file: this process is detached with
    // stdio ignored, so it is the only trace the next SessionStart can surface.
    summary = { failed: true, error: String((e && e.message) || e).slice(0, 200) };
  } finally {
    releaseBackgroundLock(lock);
  }
  try {
    fs.mkdirSync(path.dirname(statusPath), { recursive: true });
    fs.writeFileSync(statusPath, JSON.stringify({ completedAt: Date.now(), summary, surfaced: false }));
  } catch { /* best-effort — this process is detached and unwatched either way */ }
  deps.stdout('claude-tweaks: reconcile-background complete\n');
  return 0;
}

async function run(argv, deps) {
  const cmd = argv[0];
  const verb = verbFor(cmd);
  // #1143: dumb, verb-agnostic --help/-h intercept — ahead of dispatch,
  // before any lib call or resolveRunArg scan. Every subcommand here
  // (other than record-worktree, hardened separately by #1124) previously
  // fell through to its normal dispatch on a stray --help, and several of
  // those paths implicitly guess a target run dir (resolveRunDir's "newest
  // non-terminal run") when --run is absent — the exact cross-session
  // corruption hazard observed 2026-08-20 (see the now-removed docs/donts.md
  // bridging rule). Checked against the VERBS table, not a hardcoded verb
  // list, so a verb with no table entry gets no guard by design.
  // #1012, #4777: ANY undeclared --* argument (--help included — it is never
  // declared) intercepts here, before resolveRunArg or any lib call ever runs,
  // for every VERBS-table verb. A verb missing its KNOWN_FLAGS entry fails
  // closed and refuses every flag. --help/-h keeps the #1012/#1143 shape — usage
  // on stdout, exit 0 (tests/hooks-help-guard.test.js pins it). An undeclared
  // flag is a caller mistake, so it is refused on stderr with exit 1, the
  // unknown-verb shape (#1586, #4834): a caller capturing stdout gets an empty
  // value and a non-zero exit.
  if (verb) {
    // -h is a single-dash short flag, so firstUnknownFlag's `--`-prefixed
    // scan never sees it. --help is checked in every position too: the scan
    // skips the token after a VALUE_FLAGS member, so a --help sitting in a
    // value position would otherwise reach the handler as that flag's value.
    const argsAfterCmd = argv.slice(1);
    const hasHelpFlag = argsAfterCmd.includes('-h') || argsAfterCmd.includes('--help');
    if (hasHelpFlag) {
      deps.stdout(`claude-tweaks: usage: ${verb.usage}\n`);
      return 0;
    }
    const unknown = firstUnknownFlag(KNOWN_FLAGS[cmd] || [], argsAfterCmd);
    if (unknown) {
      const reason = unknown.valueFlag
        ? `${unknown.valueFlag} needs a value, got '${unknown.token}'`
        : `unknown flag '${unknown.token}'`;
      // deps.stderr never throws (realDeps.stderr is a full-write loop over fs.writeSync that retries EAGAIN
      // and swallows every other error, not process.stderr.write): a closed (EBADF)
      // or broken (EPIPE) stderr would otherwise throw into the entry's
      // `.catch(() => process.exit(0))` and turn this refusal back into the
      // silent exit 0 that #4834 removed. Pinned by tests/hooks-js-flag-strict
      // .test.js's "#4834: an unusable stderr still refuses with exit 1".
      deps.stderr(`claude-tweaks: ${cmd}: ${reason}\n`);
      deps.stderr(`claude-tweaks: usage: ${verb.usage}\n`);
      return 1;
    }
  }
  // #4932: a VERBS exception exits 1 here; EVENTS still fall through to the entry catch.
  // The `await` is load-bearing: `return verb.run(argv, deps)` would hand an async
  // handler's rejection past this catch to the entry catch, exiting 0 again.
  if (verb) {
    try {
      return await verb.run(argv, deps);
    } catch (err) {
      deps.stderr(`claude-tweaks: ${cmd}: ${err && err.message ? err.message : String(err)}\n`);
      return 1;
    }
  }
  if (!EVENTS.includes(cmd)) {
    // #1586: every table verb already dispatched before this point — reaching
    // here means `cmd` is neither a hook event (EVENTS) nor any of the named
    // subcommands (VERBS' keys). This used to silently
    // exit 0 with no output, which is exactly what let `log-decision` (not a
    // hooks.js subcommand at all — the correct tool is the separate
    // bin/log-decision.js CLI, a different script entirely that only
    // name-collides with the intended verb) no-op instead of erroring.
    // EVENTS members are invoked by the harness via stdin JSON and never hit
    // this branch with a truthy, unmatched `cmd` in practice, so a non-zero
    // exit here is safe — this is the same class of direct, skill-invoked
    // CLI call as resolve-run-dir's own non-zero exit above, not a
    // harness-dispatched hook the "never break a session" invariant covers.
    if (cmd === 'log-decision') {
      deps.stderr(
        'claude-tweaks: hooks.js has no \'log-decision\' subcommand — did you mean the separate '
        + `bin/log-decision.js CLI? Run: node "${pluginRoot(deps.env)}/bin/log-decision.js" --run <dir> --status <status> --reversibility <level> --text "..."\n`,
      );
      return 1;
    }
    if (!cmd) {
      deps.stderr('claude-tweaks: no hooks.js subcommand given\n');
      deps.stderr(usageText());
      return 1;
    }
    const suggestion = closestVerb(cmd, [...Object.keys(USAGE), ...EVENTS]);
    const hint = suggestion ? ` — did you mean '${suggestion}'?` : '';
    deps.stderr(`claude-tweaks: unrecognized hooks.js subcommand '${cmd}'${hint}\n`);
    deps.stderr(usageText());
    return 1;
  }
  const mod = loadModule(cmd);
  if (!mod || typeof mod.run !== 'function') return 0;
  // #3074: stdin was already consumed by the early prefilter gate at the top
  // of this file when this process was spawned as a tool-use hook.
  const input = ctxLib.parseInput(deps.stdin());
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : deps.cwd();
  // Two views of the same runs, because enforcement and bookkeeping want
  // different things (#62).
  //
  // `runDir`/`runState` stay owner-UNFILTERED — the newest non-terminal run
  // regardless of who owns it (the one exception: unadopted mints — bare
  // mkdir'd dirs with neither run-state.json nor decisions.md, since #721, and
  // claim-log-only mints, since #3515 — are skipped by resolveRun's fallback,
  // so a mint can no longer shadow an older adopted run, suppress E1's
  // bystander warning, or absorb a breadcrumb logged against runDir). E1's
  // working-directory gate is about this checkout, not about who owns the run:
  // its whole foreign-session branch exists to warn a bystander that the
  // checkout belongs to somebody else's worktree, which it can only do by
  // resolving a run it does not own.
  //
  // `ownedRun` is scoped to the calling session and is what may be WRITTEN to.
  // The session id comes off the hook payload, not the environment: hook
  // processes are spawned with the harness's own env, so CLAUDE_CODE_SESSION_ID
  // is not reliably present here even though `record-worktree` (a Bash-invoked
  // subcommand, not a hook) can read it.
  const runDir = ctxLib.resolveRunDir(cwd, deps.env);
  const runState = runDir ? ctxLib.readRunState(runDir) : null;
  // #3515: ownedRun resolves STRICT — a write must not be guessed into a run
  // bound to another worktree (the #3401 incident; the claim-log-only mint skip
  // applies to both resolutions). The runDir above deliberately stays
  // non-strict: E1 must still resolve a worktree-bound run it does not own.
  // The diagnostic is one line per hook process and says only that nothing was
  // attributed — whether the module would have written anything is its own call.
  const ownedRun = ctxLib.resolveRun(cwd, deps.env, input.session_id, { strictAttribution: true });
  if (Array.isArray(ownedRun.dropped) && ownedRun.dropped.length) {
    deps.stderr(`attribution: no run dir attributed — no fallback run dir matches ${cwd}; skipped ${ownedRun.dropped.join(', ')}\n`);
  }
  // #3973: the owner's own events keep the run's owner block fresh. session-start
  // refreshes it itself, before its reconcile spawn.
  if (cmd !== 'session-start') {
    try { ctxLib.refreshOwnerBlock({ input, ownedRun }, { env: deps.env }); } catch { /* never breaks a session */ }
  }
  const out = (await mod.run({ input, runDir, runState, ownedRun, cwd, env: deps.env, homeDir: deps.homeDir, spawn: deps.spawn, now: deps.now })) || {};
  if (out.json) deps.stdoutSync(JSON.stringify(out.json));
  return typeof out.exit === 'number' ? out.exit : 0;
}

// A full write to fd 2 that never throws. `fs.writeSync` can return a short count (a non-blocking
// fd 2) or throw EAGAIN (a full pipe), and ledger-row's refusal line was a flush site that waited
// for its bytes, so one write is not enough: loop to the end, pausing briefly on EAGAIN. Any other
// error (EBADF, EPIPE …) ends the write silently, since a thrown error would reach the entry catch
// and turn a refusal into exit 0 (#4834). `fs.writeSync` is looked up at call time so a test can
// patch it.
function writeAllToStderr(text) {
  const buf = Buffer.from(text);
  let off = 0;
  let stalled = 0;
  while (off < buf.length) {
    try {
      const n = fs.writeSync(2, buf, off, buf.length - off);
      if (n > 0) { off += n; stalled = 0; continue; }
    } catch (err) {
      if (!err || err.code !== 'EAGAIN') return;
    }
    // EAGAIN or a zero-byte write: wait briefly and retry, giving up after about four seconds.
    stalled += 1;
    if (stalled > 2000) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
  }
}

// Real io for the script entry. `stdout` returns a Promise so a verb that must see its
// bytes flushed before the process exits (resolve-ledger, ledger-row, check-pass-reentry)
// can `await` it; every other caller drops the Promise, as the bare write always did.
// `stderr` never throws (a closed or broken fd 2 must not turn a refusal into exit 0, #4834)
// and reaches `fs.writeSync` through the module object at call time, so a test that patches
// it sees the call. Every `deps.stderr` write is that full-write loop (writeAllToStderr) —
// verb refusals, the event tail's attribution diagnostic and the verb-exception catch alike —
// so on a full stderr pipe nobody drains it can stall for up to its ~4 s cap before it gives
// up. `stdoutSync` is the event tail's JSON: it may throw into the entry catch.
const realDeps = {
  stdout: (text) => new Promise((resolve) => { process.stdout.write(text, () => resolve()); }),
  stderr: writeAllToStderr,
  stdoutSync: (text) => { fs.writeSync(1, text); },
  cwd: () => process.cwd(),
  env: process.env,
  stdin: () => (EARLY ? EARLY.raw : ctxLib.readStdin()),
  homeDir: () => require('os').homedir(),
  now: () => new Date(),
  // Looked up at call time so a test that patches child_process.spawn sees the call.
  spawn: (file, args, options) => require('child_process').spawn(file, args, { windowsHide: true, ...options }),
};

// The script entry's `argv` is the full process.argv; `run` takes it without the two leading
// node/script entries.
function main(argv) {
  return run(argv.slice(2), realDeps);
}

if (require.main === module) {
  main(process.argv).then((code) => process.exit(code)).catch(() => process.exit(0));
}

// VERBS and its derived USAGE exported so tests/hooks-help-guard.test.js's
// table-driven suite iterates the SAME verb table this dispatcher's --help/-h
// guard and dispatch use, rather than a second, driftable copy of it.
module.exports = { main, run, realDeps, BACKGROUND_CHECKS, CLI_DEFERRED_CHECKS, KNOWN_FLAGS, USAGE, VALUE_FLAGS, VERBS };
