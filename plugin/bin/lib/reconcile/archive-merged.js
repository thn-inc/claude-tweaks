// bin/lib/reconcile/archive-merged.js — convergence check 4: archive run
// dirs whose PR has merged. Reuses `wrap-up/cleanup-procedures.md` Section
// B's mechanics (mark terminal, `git mv` the tracked `work/` subdirectory,
// plain `mv` the gitignored rest) rather than inventing a second archival
// path — cite it, don't restate its rationale. A merged PR whose console is
// rendered but unresolved is NOT archived: it still needs a human answer.
'use strict';
const fs = require('fs');
const path = require('path');
const { runGit: runGitInherited, repoPinnedEnv, isIndeterminate, repoTargetOf } = require('../hooks/git-exec');
const { withIndexLockRetry } = require('../git-retry');
const { splitNul } = require('../git-z');
const { mainCheckoutRoot } = require('../hooks/worktree-detect');
const { parseWorktreeList } = require('../hooks/worktree-reap');
const { isPathContained, escapeRegExp } = require('../shared-primitives');
const { canonicalRealpath, resolveLeaf, lstatType } = require('../path-guard');
const { runLiveness, runIdMs, LIVE_PROBES } = require('../run-liveness');
const { LEGACY_DEAD_MS } = require('../run-liveness/constants');
const { ownEventRecency } = require('../run-liveness/probes');
const { disposition } = require('../run-liveness/disposition');
const { gatherFacts } = require('../run-liveness/facts');
const { VERDICT_STEPS, verdictMarker } = require('../dispatch/merge-verdict');
const { readWorkBackend } = require('../work-backend');
const {
  iterRunDirsWithState, writeRunState, readRunState, isAdHocRunDir, isTrackedShellDir, priorWorktree,
} = require('../hooks/context');
const { resolvePrState, resolvePrStateByNumber, resolveIssueStateByNumber } = require('./pr-state');
const {
  recordResidueSuccess, clearResidue, planClear, trackResidue, pruneResidueFailures, beginCacheBatch, commitCacheBatch,
} = require('./cache');
const { escalateResidue, resolveResidue, residueRepoOf } = require('./escalate-residue');
const { isWorktreeAlwaysOn } = require('../policy');
const { prClosesIssue } = require('./release-merged');
const { closeRunState } = require('../hooks/close-run-state');
const {
  checkRunIntegrity, fallbackBranch, branchFromDecisions, worktreeListStdout, mergedEvidence,
} = require('../hooks/run-integrity');
const { readManifest, readDeferredClosures, readSingleRecordDeferredClosure } = require('../flow/manifest');
const { checkRunTiebreakCoverage } = require('../tiebreak');
const {
  readRunResidue, FILING_PENDING_RESOLUTION, FILING_LOG_REMEDY, consoleRerunCommand, DIGEST_PENDING_RESOLUTION, digestLogRemedy,
  RECHECK_APPROVED_RESOLUTION, recheckStagedId, recheckApproveCommand, recheckExecuteCommand, RECHECK_LOCAL_NOTE,
} = require('../console/residue');

// #4178: every call here addresses `root` via `-C`; an inherited GIT_DIR /
// GIT_WORK_TREE / GIT_INDEX_FILE / GIT_COMMON_DIR would silently override that
// and commit to whatever repo it names (e.g. a linked worktree's branch). Pin
// the spawn env so `-C <root>` stays in charge.
function runGit(args, cwd, opts = {}) {
  return runGitInherited(args, cwd, { ...opts, env: repoPinnedEnv(opts.env) });
}

// #5375: runGit over a caller's own environment (a CLI's injected `deps.env`),
// still pinned the same way, for helpers that take a runner rather than an
// `env` — archive-run passes it to archiveCommitLine.
function pinnedGit(env = process.env) {
  return (args, cwd, opts = {}) => runGit(args, cwd, { ...opts, env });
}

// Orphan case introduced by the dispatch/flow run-identity unification:
// dispatch mints an empty, anchored run directory (mkdir only, no
// config.yml) before claiming, then hands it to flow's first Task call as
// PIPELINE_RUN_DIR. If that call dies before flow ever adopts the directory
// (writes config.yml), the mint is orphaned — no worktree, no branch, no PR
// to resolve a state from, so the merged-PR criterion below can never catch
// it. 24h mirrors worktree-reap.js's ORPHAN_GRACE_MS: longer than any
// plausible pause before a retry picks the group back up, short enough that
// a genuinely abandoned mint is swept the next day.
const ORPHAN_MINT_TTL_MS = 24 * 60 * 60 * 1000;

// #1734: the one stat-and-compare shared by every staleness predicate in this
// file (the adhoc-superseded and orphaned-mint classifications and
// isStructurallyStuck all carried byte-identical copies). Fail-closed toward
// "not stale" on any stat failure (ENOENT, EACCES, …) — every caller relies on
// an unreadable directory being left alone rather than swept. Strict `>` (not
// `>=`): exactly-at-TTL is not yet stale.
function isStaleDir(dir, ttlMs, now = Date.now()) {
  let mtimeMs;
  try {
    mtimeMs = fs.statSync(dir).mtimeMs;
  } catch {
    return false;
  }
  return (now - mtimeMs) > ttlMs;
}

// An ad-hoc-standalone dir (`{ts}-adhoc-standalone`, minted by
// post-tool-use.js's `stampAdHocRunDir` — see `run-dir-resolve.js`'s
// `standalone` branch) never gets a config.yml either (only /flow's
// Manifesto writes one), so without this exemption it reads as an
// "abandoned pre-Manifesto mint" under the mtime rule below the moment a
// real dev session goes untouched for >24h before wrap-up finally runs —
// silently destroying the friction record #500's Friction lens depends on
// (#1117). Unlike a genuine orphaned mint (mkdir-only, no worktree, no
// branch, no PR — see this file's top comment), an ad-hoc dir's
// run-state.json always carries a real `worktree`, so its correct lifecycle
// answer is the eventual-supersession path below (the adhoc-superseded
// classification), not this blind mtime heuristic: exempt it here,
// permanently, rather than giving it a longer TTL that just moves the same
// race further out.
//
// #1604: the suffix match alone is not sufficient corroboration — a
// malformed or mkdir-only dir sharing the suffix would also fall through
// the orphaned-mint classification (exempt) and the merged-PR path
// (no-worktree/no-branch skip), leaking the same way a genuine ad-hoc mint
// used to before this fix.
// Require the invariant the comment above actually asserts: a real
// run-state.json with a non-empty `worktree` field. A dir that merely
// carries the suffix without that is NOT treated as ad-hoc here — it falls
// through to the ordinary orphaned-mint mtime sweep instead, same as any
// other malformed mint.
function isAdHocStandaloneMint(dir) {
  return !!readAdHocState(dir);
}

// The run-state of a genuine ad-hoc mint (the test above), or null — one read,
// so a caller that needs the state too never re-reads a file that can vanish.
function readAdHocState(dir) {
  if (!isAdHocRunDir(dir)) return null;
  const state = readRunState(dir);
  return state && typeof state.worktree === 'string' && state.worktree ? state : null;
}

// #2724: an ad-hoc dir is a session friction log, "not a pipeline run"
// (docs/hooks.md), so having no branch, worktree or PR is its normal state —
// not stuckness. Every genuine ad-hoc dir has a sweep that archives it once its
// session has ended: `adhoc-superseded` for a dir whose recorded worktree is a
// linked worktree (no longer registered, ADHOC_SUPERSEDED_TTL_MS passed), and
// `adhoc-session-ended` (#4179) for a dir stamped with the main checkout (dead
// session, ADHOC_SESSION_ENDED_GRACE_MS passed). So structurally-stuck
// escalation, which would only nag about a dir those sweeps already own, exempts
// all of them.
const ADHOC_INTRINSIC_STUCK_REASONS = new Set(['no-branch', 'no-worktree', 'no-pr']);
const ADHOC_EXEMPT_WHY = 'is an ad-hoc session directory: no branch, worktree or PR is its normal state, and reconcile archives it once its session has ended (adhoc-superseded for a linked worktree, adhoc-session-ended for the main checkout)';

function isAdHocIntrinsicSkip(dir, reason) {
  return ADHOC_INTRINSIC_STUCK_REASONS.has(reason) && !!readAdHocState(dir);
}

// #4179: the sweep `adhoc-superseded` cannot make. A dir stamped with the main
// checkout is never superseded — the main checkout is always a registered
// worktree — so it needs a different end-of-session signal: the session's own
// liveness. ADHOC_SESSION_ENDED_GRACE_MS is the quiet period a dead-reading
// session must also have been untouched for before its dir is archived, a wide
// margin for wrap-up's reflect pass (or a human) to consume the friction record
// first — 7 days, the same window structurally-stuck gives a stuck dir.
const ADHOC_SESSION_ENDED_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

// True only when the state's recorded worktree provably resolves to the main
// checkout that holds `dir` — for any run dir, ad-hoc or not (#4421). Compares
// real paths, so a dir reached through a symlink (/var vs /private/var) never
// reads a main-checkout stamp as linked; any unprovable path — missing,
// unresolvable, absent, relative or non-string — is false (a relative path would
// resolve against the process cwd, so reconcile run from the main checkout would
// read `.` as the main checkout). It does no ad-hoc check.
function recordedWorktreeIsMainCheckout(dir, state) {
  if (!state || typeof state.worktree !== 'string' || !state.worktree || !path.isAbsolute(state.worktree)) return false;
  const mainRoot = canonicalRealpath(path.resolve(dir, '..', '..', '..'));
  if (!mainRoot) return false;
  const leaf = resolveLeaf(state.worktree);
  return leaf.state === 'resolved' && leaf.path === mainRoot;
}

// True only for a genuine ad-hoc dir whose recorded worktree provably resolves
// to the main checkout that holds it (recordedWorktreeIsMainCheckout, behind the
// ad-hoc gate), so an unprovable dir is never swept on liveness evidence.
function isMainCheckoutAdHoc(dir) {
  const state = readAdHocState(dir);
  return !!state && recordedWorktreeIsMainCheckout(dir, state);
}

// runLiveness with its worktree-path probe forced to 'missing'. For a
// main-checkout ad-hoc dir the worktree-lock and last-commit evidence belong to
// the checkout every session shares, not to this session: the main checkout is
// always locked-in-use and its newest commit is routinely seconds old, so as-is
// the verdict reads `unknown` for every real main-checkout dir and never
// `dead`. With the path probe out of the picture, the remaining per-session
// evidence (its own events log, session markers) decides, and a legacy dir
// silent past the dead threshold reads `dead`.
function adHocSessionLiveness(dir) {
  return runLiveness(dir, { probes: { pathType: () => ({ type: 'missing' }) } }).verdict;
}

// #4421: the run-liveness verdict + evidence behind the `abandoned-interrupted`
// kind — runLiveness's own answer, with the same worktree-path adjustment as
// adHocSessionLiveness but applied to ANY run dir whose recorded worktree is the
// main checkout (recordedWorktreeIsMainCheckout, not the ad-hoc-only gate): there
// the worktree-lock and last-commit evidence belong to the shared checkout, not
// to this run. State is read from disk, the same file runLiveness reads.
// `probes` (#3977) are extra run-liveness probes merged under the adjustment —
// SessionStart's banner passes a lockInUse that reads one shared worktree listing.
// `env` (optional, #5377) binds the remaining probes' git and ps children to it.
// -> { verdict, evidence }
function defaultRunVerdict(dir, now, probes = {}, env) {
  const adjust = recordedWorktreeIsMainCheckout(dir, readRunState(dir));
  return runLiveness(dir, {
    now, probes: adjust ? { ...probes, pathType: () => ({ type: 'missing' }) } : probes, ...(env ? { env } : {}),
  });
}

// #1604: the "swept once genuinely superseded" half of #1117's own design
// that never shipped. A genuine ad-hoc mint (isAdHocStandaloneMint already
// corroborated) whose recorded worktree no longer resolves in a fresh
// `git worktree list` — the session has definitively ended — is pure
// clutter once ADHOC_SUPERSEDED_TTL_MS has passed since the dir was last
// touched. A still-live one (worktree still registered) is NEVER swept here,
// regardless of age — that is #1117's own invariant, unchanged. Longer than
// ORPHAN_MINT_TTL_MS by two orders of magnitude: a torn-down worktree is
// unambiguous "session over" evidence (unlike a bare mtime heuristic on a
// never-adopted mint), so this window exists only to give wrap-up's own
// reflect pass (or a human) a wide margin to consume the friction record
// before this backstop claims it, not to guard against a false positive.
const ADHOC_SUPERSEDED_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// #2227: a state-less run dir can still hold git-tracked content — a
// materialized work/{n}-spec.md whose run-state.json only ever existed in
// the worktree copy (record #1594's shape; materialize.md commits work/ on
// the branch, and it reaches the main checkout by merge with none of the
// gitignored state files alongside it). archiveOrphanedMint's bare
// fs.renameSync would leave that as an unstaged deletion nothing commits;
// archiveRunDir's git mv + commit is what tracked content needs, and it
// does not require run-state.json. `git ls-files -- <dir>` lists nothing
// for a genuinely untracked mint, which keeps that case on the fs-only path.
// Only a successful, empty listing proves "untracked". Any probe failure —
// indeterminate (timeout/spawn/no-git, git-exec.js's isIndeterminate) or a
// definitive git-error (a corrupt index, an unreadable object store) — is
// not that proof: assume tracked and let archiveRunDir refuse visibly (its
// own ls-files guard fails closed on any failure, `ls-files-failed`) rather
// than let this helper be the one place a failed probe quietly selects the
// bare fs rename.
function hasTrackedContent(root, dir) {
  const listed = runGit(['ls-files', '--', dir], root); // git-path-read: not a path list (emptiness only)
  if (listed.failure) return true;
  return (listed.stdout || '').length > 0;
}

// #1982: one constructor for every `{ ok: false, reason }` refusal this file
// returns, so each carries a `hint` key (string or `null`) beside its
// reason — co-locating the recovery story with the detector rather than
// leaving it to a dispatcher-side `if (reason === '…')` string match that
// drifts the moment a reason code is renamed. `hooks.js`'s `archive-run`
// verb reads only `ok`/`reason`/`hint`/`movedEntries`/`commit` off the result; it no
// longer special-cases any specific reason string.
// Hints stay `null` for the codes whose one-line reason already says what
// happened — writing prose for all fourteen-odd reason codes here would be
// speculative work this file doesn't need. Only `audit-untracked` (hint
// built where `untrackedAuditFiles` is computed, below) and the
// `move-failed`/`git-mv-failed`/`git-mv-failed-partial-revert`/
// `work-twin-resolve-failed`/`work-twin-resolve-failed-partial-revert`
// refusals (hint set from `lastError` when present) carry one today.
// Not used by `decideArchiveCore`'s pure `{ action: 'skip', reason }` skip path
// (`gh-absent`/`network-failure`/`console-unresolved`/`console-residue`/`console-never-rendered*`,
// further down this file) — a different shape, consumed inside the
// reconcile loop rather than by `hooks.js`'s `archive-run` verb; left alone
// deliberately.
function refusal(reason, { hint = null, ...extra } = {}) {
  return { ok: false, reason, hint, ...extra };
}

// #2346: the one commit this file's archival path makes, wrapped so a
// transient `index.lock` collision (a sibling agent's git call or a
// PostToolUse hook holding the lock in the same shared main checkout) is
// retried rather than surfacing as a hard `commit-failed` refusal.
const commitGit = withIndexLockRetry(runGit);

// #3721: the archive commit's subject, written once so the commit and
// `readArchiveCommit`'s own-commit check cannot drift apart.
function archiveCommitSubject(runId) {
  return `[reconcile] archive run ${runId}`;
}

// #3721: what the archive commit landed as, read straight after it so
// `archive-run` can say where it went. `null` in either field means that probe
// went unanswered — never a stand-in value. `branch` is 'detached' only when
// `symbolic-ref` answers exit 1 (HEAD is not a symbolic ref); a timeout or any
// other exit code is an unanswered probe, not a detached HEAD.
// The sha and subject come from one spawn; a subject that is not this run's own
// archive commit means a sibling session committed in the window, so the sha is
// not ours to report.
function readArchiveCommit(root, runId, git = runGit) {
  const head = git(['show', '-s', '--format=%h%n%s', 'HEAD'], root);
  let sha = null;
  if (!head.failure && head.stdout) {
    const [short, subject] = head.stdout.split('\n');
    if (short && subject === archiveCommitSubject(runId)) sha = short;
  }
  const ref = git(['symbolic-ref', '--quiet', 'HEAD'], root);
  let branch = null;
  if (!ref.failure && ref.stdout) branch = ref.stdout.replace(/^refs\/heads\//, '');
  else if (ref.failure && ref.exitCode === 1) branch = 'detached';
  return { sha, branch };
}

// #3721: the live HEAD's push state, for `archiveCommitLine`. Any unanswered probe is 'push state unknown'.
function readPushState(root, git) {
  const ref = git(['symbolic-ref', '--quiet', 'HEAD'], root);
  if (ref.failure) return ref.exitCode === 1 ? 'no upstream configured' : 'push state unknown';
  if (!ref.stdout) return 'push state unknown';

  const upstream = git(['for-each-ref', '--format=%(upstream:short)', ref.stdout], root);
  if (upstream.failure) return 'push state unknown';
  if (!upstream.stdout) return 'no upstream configured';

  const ahead = git(['rev-list', '--count', '@{upstream}..HEAD'], root);
  // A zero count means something pushed between the commit and this probe: not "not pushed".
  if (!ahead.failure && Number(ahead.stdout) > 0) return `not pushed — ${ahead.stdout} ahead of ${upstream.stdout}`;
  return 'push state unknown';
}

// #3721: the one stdout line `archive-run` prints for the commit it made.
// Informational — it never throws and never fails the verb. The push state is
// re-derived from the live HEAD ref, not `commit.branch`, so a branch literally
// named "detached" keeps its real upstream.
function archiveCommitLine(root, commit, git = runGit) {
  let state;
  try {
    state = readPushState(root, git);
  } catch {
    state = 'push state unknown';
  }
  const { sha, branch } = commit;
  if (sha && branch) return `claude-tweaks: committed ${sha} on ${branch} (${state})`;
  if (sha) return `claude-tweaks: committed ${sha} but could not read its branch (${state})`;
  if (branch) return `claude-tweaks: committed the archive move on ${branch} but could not read its sha (${state})`;
  return `claude-tweaks: committed the archive move but could not read its sha and branch (${state})`;
}

// An orphaned mint that reaches this function has nothing to git-mv and
// nothing to finalize as terminal (no run-state.json, since record-worktree
// never ran on it) — moving each top-level entry into its archive twin is
// the whole operation. A state-less dir that DOES carry tracked content (a
// materialized work/ spec) never gets here: archiveMerged's orphaned-mint
// branch routes it to archiveRunDir instead (#2227, hasTrackedContent above).
//
// Entry-by-entry, not a single whole-dir fs.renameSync: the archive twin can
// already exist and be non-empty by the time this runs — a prior attempt
// (this same orphaned-mint path, or an earlier archiveRunDir attempt that
// moved some content there before failing on a later step) can leave a
// partially-populated destination — and POSIX rename() of a whole directory
// onto an existing NON-empty directory throws ENOTEMPTY unconditionally,
// permanently wedging this run dir at move-failed (#1713, #1714). Mirrors
// the same entry-by-entry pattern archiveRunDir already uses for its own
// top-level and per-spec-dir loops, for the identical reason — see that
// function's "spec-{N}/ dirs are excluded here" comment above.
function archiveOrphanedMint(root, dir) {
  const runId = path.basename(dir);
  const archiveDir = path.join(root, '.claude-tweaks', 'pipelines', 'archive', runId);
  try {
    fs.mkdirSync(archiveDir, { recursive: true });
  } catch (err) {
    return refusal('move-failed', { lastError: err && err.message, hint: (err && err.message) || null });
  }
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch (err) {
    return refusal('move-failed', { lastError: err && err.message, hint: (err && err.message) || null });
  }
  const movedThisPass = [];
  for (const name of entries) {
    const src = path.join(dir, name);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(archiveDir, name);
    try {
      fs.renameSync(src, dest);
    } catch (err) {
      const fullyReverted = revertPlainMoves(movedThisPass);
      const reason = fullyReverted ? 'move-failed' : 'move-failed-partial-revert';
      return refusal(reason, {
        lastError: err && err.message,
        hint: reason === 'move-failed' ? ((err && err.message) || null) : null,
      });
    }
    movedThisPass.push([src, dest]);
  }
  try {
    fs.rmdirSync(dir);
  } catch {
    /* best-effort — non-empty for an unexpected reason (a late write racing
       this pass, the same class context.js's own late-write guard exists
       for), or already gone; a genuinely non-empty leftover is picked up
       again by the next pass's orphaned-mint classification. */
  }
  return { ok: true };
}

// Same 24h window as ORPHAN_MINT_TTL_MS, and for the same reason — longer than
// almost every pause before a run is resumed (#4437 measured one resume past 24h,
// an undercount; docs/reconcile-checks.md has the counts), short enough that a
// genuinely abandoned one is swept the next day. Deliberately not a second,
// differently-tuned constant. Since #4421 it is the silence FLOOR below which no
// run-liveness verdict is even asked, and the window a `dead` verdict must have
// outlasted; an `unknown` verdict with no live positive waits LEGACY_DEAD_MS (72h).
const STALE_INTERRUPTED_TTL_MS = ORPHAN_MINT_TTL_MS;

// The run's records that its merged PR does NOT close -> ascending record
// numbers. Pure — no I/O. `undefined` when the verdict cannot be decided
// (no repo slug, or the PR carries no closingIssuesReferences array): the
// caller must fail closed, never read that as "all closed".
function unclosedRecords(prState, records, repoSlug) {
  if (!repoSlug) return undefined;
  const verdicts = records.map((n) => prClosesIssue(prState, n, repoSlug));
  if (verdicts.includes(undefined)) return undefined;
  return records.filter((_, i) => verdicts[i] === false).sort((a, b) => a - b);
}

// A run's PR state + its console state -> what to do. Pure — no I/O.
//   { action: 'archive' } | { action: 'skip', reason, unclosed? }
// `recordCheck` (#3503) is `{ records, repoSlug, repoRefusal }`: a merged PR archives only
// when it closes every one of the run's records. Absent, or with no records,
// it is ignored and the decision is byte-identical to the pre-#3503 table.
// `unclosed` (ascending record numbers) rides on a `merged-partial` skip only.
// That skip is the gate's first word, not the last: the callers settle it with
// `settleMergedPartial` below (issue-state probe, empty-linkage fallback).
// #1732: the merged-PR decision, called by archiveMergedRun (with real staged
// evidence, #3249) and byNumberRecordSkip. It is never routed through
// classifyRunDir: it has no TTL of its own to own — only the mtime/recency
// kinds do. The `Core` suffix is a leftover from the removed wrapper, kept so
// existing callers need no change.
//
// #3945: `coverage` (checkRunTiebreakCoverage's `{ artifactPresent,
// artifactValid, missing }`) is evaluated only at the two points that would
// otherwise return `{ action: 'archive' }`, so it sits after every guard above.
// Absent, it is ignored — byte-identical to the 4-arg decision. `artifactPresent:
// false` skips only the artifact checks: #4171's `unfiledCantTell` is evaluated
// regardless of it. Each skip carries its own recovery `hint`.
function decideArchiveCore(prState, consoleState, hasStagedPending, recordCheck, coverage) {
  if (prState === 'gh-absent') return { action: 'skip', reason: 'gh-absent' };
  if (prState === 'network-failure') return { action: 'skip', reason: 'network-failure' };
  if (prState === 'invalid-arguments') return { action: 'skip', reason: 'invalid-arguments' };
  if (prState === 'pr-not-found') return { action: 'skip', reason: 'pr-not-found' };
  // #4794: pr-state's by-number lookup says 'unknown-host' when the primary call failed and the gate
  // refuses origin. It never reaches the repoRefusal skip below (that needs a MERGED PR object), so it
  // gets its own skip, with the refusal as the remedy `hint` when the caller's record check carries it.
  if (prState === 'unknown-host') {
    const refusal = recordCheck && recordCheck.repoRefusal;
    return refusal ? { action: 'skip', reason: 'unknown-host', hint: refusal } : { action: 'skip', reason: 'unknown-host' };
  }
  if (!prState) return { action: 'skip', reason: 'no-pr' };
  if (prState.state !== 'MERGED') {
    return { action: 'skip', reason: prState.state === 'OPEN' ? 'pr-open' : 'pr-closed-unmerged' };
  }
  if (consoleState === 'unresolved') return { action: 'skip', reason: 'console-unresolved' };
  // #3949: a resolved console can still hold an item no human has reviewed — block until acknowledged.
  if (consoleState === 'residue') return { action: 'skip', reason: 'console-residue' };
  // #1130: this sweep's population is non-terminal runs only
  // (iterRunDirsWithState skips status:'clean'), so an absent console.json
  // here always means wrap-up never rendered a console for this run — never
  // the empty-console fast path, which closes the run terminal and archives
  // via the archive-run verb without ever reaching this sweep. Archiving on
  // mere PR-merge swept live runs with pending staged decisions (#657).
  //
  // #3249: that protection is about a run with genuinely *pending, unresolved*
  // staged decisions — but the fast-lane auto-merge short-circuit
  // (wrap-up/auto-merge-short-circuit.md) renders its console content as a
  // non-blocking PushNotification FYI and never writes console.json at all,
  // making this skip permanent for every such run regardless of whether
  // anything was ever actually staged. `hasStagedPending` is computed by the
  // caller (this function stays pure — no I/O of its own) from the run's own
  // staged/ directory; only an explicit `false` unlocks the archive path, so
  // every existing 2-arg call site (and any caller that genuinely doesn't
  // know) keeps today's unconditional skip.
  // #3297: a true `hasStagedPending` gets its own reason — the run has real
  // pending items and no console will ever render, so only a human can
  // converge it (STRUCTURALLY_STUCK_REASONS tracks it). Unknown (undefined)
  // keeps the plain, untracked reason.
  if (consoleState === 'none' && hasStagedPending !== false) {
    if (hasStagedPending === true) return { action: 'skip', reason: 'console-never-rendered-staged-pending' };
    return { action: 'skip', reason: 'console-never-rendered' };
  }
  if (!recordCheck || !recordCheck.records || recordCheck.records.length === 0) return archiveUnlessTiebreakGap(coverage);
  // #4794: a refused origin is not an unresolved one — the refusal rides as the per-run remedy `hint`.
  if (recordCheck.repoRefusal) return { action: 'skip', reason: 'unknown-host', hint: recordCheck.repoRefusal };
  if (!recordCheck.repoSlug) return { action: 'skip', reason: 'no-repo-slug' };
  const unclosed = unclosedRecords(prState, recordCheck.records, recordCheck.repoSlug);
  if (unclosed === undefined) return { action: 'skip', reason: 'closing-issues-unknown' };
  if (unclosed.length > 0) return { action: 'skip', reason: 'merged-partial', unclosed };
  return archiveUnlessTiebreakGap(coverage);
}

// #3945: the recovery text rides on the skip itself — decideArchiveCore's other
// skips carry no hint, and archiveRunDir's refusal() hints are a different path.
const TIEBREAK_COVERAGE_HINT = "re-run the review step's findings writer for this run, or delete review-findings.json if the run predates the tiebreak";

// #4171: an auto-merge path renders no console, so a can't-tell finding the run held is
// lost at archive time unless it was filed. `coverage.unfiledCantTell` names the unfiled ones.
// `{run-dir}` is a placeholder; archive-run substitutes the real run dir before printing.
const CANT_TELL_UNFILED_HINT = "file the run's can't-tell findings — an auto-merge path (the wrap-up short-circuit or the dispatch bundle Auto-merge gate) rendered no console to file them — through wrap-up/review-console.md's Can't-tell filings (console-filings.js --run \"{run-dir}\"; a spec-N/-prefixed id is filed and logged with --run \"{run-dir}/spec-N\", its own decisions.md), logging each as '{item} filed as #{n} (work-fingerprint {fp})', or, for a drop-recommended one, '{item} digested (work-fingerprint {fp})' once its digest entry is posted, or write a resolved console.json";

// `{ action: 'archive' }` unless the run's findings artifact is present and
// either unreadable/malformed or lists a finding with no verdict line, or (#4171)
// an auto-merge run holds a can't-tell finding with no filed record.
function archiveUnlessTiebreakGap(coverage) {
  if (!coverage) return { action: 'archive' };
  if (coverage.artifactPresent) {
    if (!coverage.artifactValid) return { action: 'skip', reason: 'tiebreak-artifact-invalid', hint: TIEBREAK_COVERAGE_HINT };
    if (Array.isArray(coverage.missing) && coverage.missing.length > 0) {
      return { action: 'skip', reason: 'tiebreak-coverage-missing', missing: coverage.missing, hint: TIEBREAK_COVERAGE_HINT };
    }
  }
  if (Array.isArray(coverage.unfiledCantTell) && coverage.unfiledCantTell.length > 0) {
    return { action: 'skip', reason: 'cant-tell-unfiled', unfiled: coverage.unfiledCantTell, hint: CANT_TELL_UNFILED_HINT };
  }
  return { action: 'archive' };
}

// #4171: the item ids of the run's can't-tell findings with no filed evidence — `[]` unless the run
// merged through the auto-merge short-circuit with no console (the only shape that silently drops
// them). A spec dir's items are `spec-N/`-prefixed. A read failure fails closed.
function unfiledCantTellFindings(runDir) {
  if (readTopLevelConsoleState(runDir) !== 'none' || !consoleReplacedByAutoMerge(runDir)) return [];
  // Lazy: finding-outcomes loads console/resolve.js, which loads wrap-up/pack.js — reconcile/index.js
  // must not pull pack.js at module load (#4060).
  const { unfiledCantTell } = require('../console/finding-outcomes');
  const deps = {
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    readdir: (p) => { try { return fs.readdirSync(p); } catch { return []; } },
  };
  // console/resolve.js swallows a read failure into an empty decisions.md, which would read as "no
  // findings" — so probe decisions.md here: any non-ENOENT read error is unreadable (fails closed).
  const unfiledIn = (dir, prefix) => {
    try { fs.readFileSync(path.join(dir, 'decisions.md'), 'utf8'); } catch (err) {
      if (!(err && err.code === 'ENOENT')) return [`(unreadable: ${prefix}decisions.md: ${err && err.message})`];
    }
    return unfiledCantTell({ runDir: dir, deps }).map((u) => `${prefix}${u.item}`);
  };
  try {
    return [
      ...unfiledIn(runDir, ''),
      ...listSpecDirs(runDir).sort().flatMap((name) => unfiledIn(path.join(runDir, name), `${name}/`)),
    ];
  } catch (err) {
    return [`(unreadable: ${err && err.message})`];
  }
}

// The run's coverage for a caller that holds a run dir; undefined without one.
function runTiebreakCoverage(dir) {
  return dir ? { ...checkRunTiebreakCoverage(dir, listSpecDirs(dir)), unfiledCantTell: unfiledCantTellFindings(dir) } : undefined;
}

// 'unresolved' | 'resolved' | 'none' (no console.json rendered — #1130:
// blocks this sweep's archival unless staged/ holds nothing pending, #3249 —
// see hasStagedItems; the empty-console fast path archives via the
// archive-run verb instead). 'resolved' fires on `resolved === true` OR a
// non-empty (post-trim) string `executedAt` — the documented write order
// (`_shared/console-execution.md`) now sets both in the final console.json
// write, but consoles written before that change carry `executedAt` alone,
// so either counts. console-execute.js's preFetchSkipReason applies the
// same acceptance rule — keep the two readers agreeing, or an executed
// console classifies 'resolved' here while re-detecting as `ready` there.
//
// #3949: a 'resolved' or 'none' top-level state becomes 'residue' when the run
// holds an unresolved item (pending / keep-staged, or a PR console item whose
// outcome is filing-failed / reverse-failed, #4172) no human has acknowledged —
// in console.json or any spec-*/console.json — or a console.json that cannot be
// read (fails closed). 'unresolved' keeps precedence. An item whose staged file
// is gone is `missing`, not residue (residue.js's readRunResidue).
function readConsoleState(runDir) {
  const base = readTopLevelConsoleState(runDir);
  if (base === 'unresolved') return base;
  return hasConsoleResidue(runDir) ? 'residue' : base;
}

function readTopLevelConsoleState(runDir) {
  let raw;
  try { raw = fs.readFileSync(path.join(runDir, 'console.json'), 'utf8'); } catch { return 'none'; }
  try {
    const parsed = JSON.parse(raw);
    const resolved = parsed && (parsed.resolved === true
      || (typeof parsed.executedAt === 'string' && parsed.executedAt.trim().length > 0));
    return resolved ? 'resolved' : 'unresolved';
  } catch {
    return 'unresolved'; // unparseable console state fails closed — never silently archived
  }
}

// The unacknowledged-residue evidence for a run: the item count across
// unacknowledged consoles, the console.json paths that could not be read, and
// one `{id} ({resolution})` name per open item (#4172: so a refusal can say which).
function consoleResidue(runDir) {
  const { consoles, unreadable } = readRunResidue(runDir);
  const open = consoles.filter((c) => !c.acknowledged);
  const names = open.flatMap((c) => c.items.map((i) => `${typeof i.id === 'string' ? i.id : '(no id)'} (${i.resolution})`));
  return { items: names.length, unreadable, names };
}

// The remedy for open console items, shared by the archive-run verb's refusal
// line and the reconcile sweep's hint so the two cannot word the ack differently.
function consoleAckRemedy(runDir) {
  return `review them, then run console-residue.js --ack --run "${runDir}"`;
}

// The dirs of the unacknowledged consoles holding an item of `resolution`. The re-run command depends on no item id
// (residue.js's consoleRerunCommand), so an item with no usable id still gets its remedy.
function pendingConsoleDirs(consoles, resolution) {
  return consoles.filter((c) => !c.acknowledged && c.items.some((i) => i.resolution === resolution))
    .map((c) => path.dirname(c.path));
}

function filingRemedyOf(consoles) {
  const commands = pendingConsoleDirs(consoles, FILING_PENDING_RESOLUTION).map((consoleDir) => consoleRerunCommand({ consoleDir }));
  if (commands.length === 0) return '';
  return `re-run the planned filing(s): ${commands.join('; ')}, then ${FILING_LOG_REMEDY}`;
}

function digestRemedyOf(consoles, alsoRerun) {
  const dirs = pendingConsoleDirs(consoles, DIGEST_PENDING_RESOLUTION);
  if (dirs.length === 0) return '';
  const commands = dirs.filter((d) => !alsoRerun.includes(d)).map((consoleDir) => consoleRerunCommand({ consoleDir }));
  const logRemedy = digestLogRemedy({ consoleDir: dirs.length > 1 ? "{that console's dir}" : dirs[0] });
  if (commands.length === 0) return `the same re-run also settles the planned digest entries, then ${logRemedy}`;
  return `re-run the planned digest entries: ${commands.join('; ')}${commands.length < dirs.length ? ' (the re-run above also settles the others)' : ''}, then ${logRemedy}`;
}

// #6284: the re-check remedies — an `execute` line per approved-unexecuted proposal, and an `approve` line per staged
// proposal no human has approved (the unattended `followup-recheck-human-call` item). '' for either when none is open.
function recheckRemediesOf(consoles) {
  const execute = [];
  const approve = [];
  let local = false;
  for (const c of consoles.filter((con) => !con.acknowledged)) {
    const consoleDir = path.dirname(c.path);
    for (const item of c.items) {
      const id = recheckStagedId(item);
      if (!id) continue;
      if (item.resolution === RECHECK_APPROVED_RESOLUTION) {
        const localMerged = Boolean(item.approval) && item.approval.pr === 'local';
        local = local || localMerged;
        execute.push(recheckExecuteCommand({ consoleDir, id, localMerged }));
      }
      else if (item.resolution === 'pending' && !item.approval) approve.push(recheckApproveCommand({ consoleDir, id }));
    }
  }
  return [
    execute.length ? `execute the approved re-check proposal(s) after the merge: ${execute.join('; ')}` : '',
    approve.length ? `approve a staged re-check proposal, then execute it after the merge: ${approve.join('; ')}` : '',
    // Its own remedy part, never between the commands, so each command stays paste-ready.
    local ? `each --local-merged execute: ${RECHECK_LOCAL_NOTE}` : '',
  ].filter(Boolean);
}

// #4170: the remedy for a planned can't-tell filing that has no record — the paste-ready
// `console-filings.js` re-run (default selection, no `--only`), one per unacknowledged console holding a
// `filing-pending` item. '' when no such item is open.
function filingRerunRemedy(runDir) {
  return filingRemedyOf(readRunResidue(runDir).consoles);
}

// #4679: the digest twin — the same paste-ready `console-filings.js` re-run (it plans digest entries too), one per
// unacknowledged console holding a `digest-pending` item, then the digest log remedy. '' when no such item is open.
// `alsoRerun` is the dirs whose re-run the caller already names (a console holding both kinds): they are
// pointed at, not repeated.
function digestRerunRemedy(runDir, alsoRerun = []) {
  return digestRemedyOf(readRunResidue(runDir).consoles, alsoRerun);
}

// The re-run remedies for a run's open console items, each console's one command named once: the digest remedy
// leaves out the re-run of a console the filing remedy already names. One read of the run's consoles.
function rerunRemedies(runDir) {
  const { consoles } = readRunResidue(runDir);
  return [filingRemedyOf(consoles), digestRemedyOf(consoles, pendingConsoleDirs(consoles, FILING_PENDING_RESOLUTION)), ...recheckRemediesOf(consoles)].filter(Boolean);
}

// The recovery line for a console-residue skip: name the open items, the
// unreadable console.json files to repair, or both when both block. The re-run remedies are additions to each
// other (a console can hold both kinds); only the ack is the alternative.
function consoleResidueHint(runDir) {
  const { names, unreadable } = consoleResidue(runDir);
  const parts = [];
  if (names.length > 0) {
    const reruns = rerunRemedies(runDir);
    parts.push(`unresolved: ${names.join(', ')} — ${reruns.length ? `${reruns.join('; ')}; or ` : ''}${consoleAckRemedy(runDir)}`);
  }
  if (unreadable.length > 0) parts.push(`repair or remove ${unreadable.join(', ')}`);
  return parts.join('; ');
}

function hasConsoleResidue(runDir) {
  const { items, unreadable } = consoleResidue(runDir);
  return items > 0 || unreadable.length > 0;
}

// #3249: whether this run's staged/ directory holds any staged item —
// used to distinguish "nothing was ever staged, safe to archive on a
// never-rendered console" from "staged/ genuinely holds unapproved items"
// (the #657/#1130 protection this file's console-never-rendered skip
// exists for). Dotfiles (a stray .DS_Store) are not items: the console's
// own reader (console/resolve.js readSnapshot) filters names starting with
// `.` the same way — keep the two agreeing. Returns false when no staged/
// directory exists (ENOENT) or each one holds only dotfiles or nothing — an
// absent and an empty staged/ directory are the same signal (nothing
// pending). Any other read failure (EACCES, ENOTDIR, EIO, …) is not the
// same signal — it means the contents are genuinely unprovable, not
// genuinely empty — so it fails closed (true, "treat as pending") the same
// way readConsoleState's own catch two functions above fails closed on an
// unparseable console.json; this is the one function the #657/#1130
// protection's archive decision rests on, so an ambiguous read must never
// resolve toward "safe to archive" (review finding, #3249).
//
// #3416: a multi-spec run dir (`plugin/skills/flow/multispec-run-dir-layout.md`)
// keeps each spec's staged items under `spec-{N}/staged/`, so both the
// top-level staged/ and every spec-{N}/staged/ are checked. This is
// deliberately wider than console/resolve.js's readSnapshot, which reads only
// the top-level staged/: where the two disagree, this check fails toward NOT
// archiving (a pending per-spec proposal the console does not surface still
// blocks the archive), never toward archiving it.
//
// #3668: listStagedItems is the walk itself (names, not just a verdict) so the
// archive-run verb can name what is pending; hasStagedItems is its non-empty
// check. Spec dirs and names are sorted because readdir order is unspecified.
// An unreadable staged/ is reported as one `{rel}/ (unreadable: {code})` entry,
// so the refusal names the directory it could not prove empty.
function listStagedItems(runDir) {
  const stagedRels = [
    'staged',
    ...listSpecDirs(runDir).sort().map((name) => `${name}/staged`),
  ];
  const items = [];
  for (const rel of stagedRels) {
    try {
      for (const n of fs.readdirSync(path.join(runDir, rel)).sort()) {
        if (!n.startsWith('.')) items.push(`${rel}/${n}`);
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') items.push(`${rel}/ (unreadable: ${(err && err.code) || 'unknown'})`);
    }
  }
  return items;
}

function hasStagedItems(runDir) {
  return listStagedItems(runDir).length > 0;
}

// #3668: the auto-merge short-circuit renders no console, so its staged/ items were
// never shown to a human. Its decisions.md line is the signal, and it has two
// producers: `Fast-lane auto-merge: issue #{n}` on the auto:merge-label path
// (wrap-up/auto-merge-short-circuit.md), and `Manifesto-authorized auto-merge:
// issue #{n}` on the merge-authorization-lever path (wrap-up/manifesto-authorized-merge.md,
// its "Log line" section). That is the one 'none'-console path this guard covers: other
// terminal runs keep staged/ by design (in-terminal consoles, fleet-approved closes,
// tidy --approve runs) and must still archive. The line's absence, or a missing
// decisions.md (ENOENT), leaves the guard off; any other read failure is unprovable
// and fails toward NOT archiving, like hasStagedItems and readConsoleState. Agents reuse the bare phrase "Fast-lane
// auto-merge: issue #N" in free-form text (a short-circuit that did not fire, a
// console that resolved afterward), so the match requires the canonical
// continuation the short-circuit's own log template writes (`, assess-agent-
// autonomy verdict auto-merge`), and a `Review Console: terminal decision` line
// turns the signal off: a console was presented and resolved.
// #3740: the dispatch bundle Auto-merge gate (dispatch/settle-and-merge.md) is a third
// producer of the same console-less merge, with two lines: the per-member verdict
// `Auto-merge gate: #{n} assess-agent-autonomy verdict auto-merge.` written before the
// merge, and the local-merge group line `Auto-merge: group [{issues}], assess-agent-
// autonomy verdict auto-merge for every member` written after it. The gate's
// `verdict needs-human` fall-back line is not a producer: a Review Console renders after
// it. `verdict auto-merge` never matches `verdict needs-human`; the gate pattern's
// trailing `.` keeps it off longer tokens such as `auto-merge-pending`. A mixed group
// (one member `auto-merge`, another `needs-human`) still reads true by design: the
// fail-safe refuses the archive, and the console that then renders writes the
// `Review Console: terminal decision` line that turns the signal off. The gate pattern is
// built from dispatch/merge-verdict.js's marker, the module that owns that text, so the
// two cannot drift.
const BUNDLE_GATE_MARKER_PATTERN = escapeRegExp(verdictMarker(VERDICT_STEPS.gate, 'N')).replace('#N', '#\\d+');
const BUNDLE_GATE_PASS_RE = new RegExp(`${BUNDLE_GATE_MARKER_PATTERN}\\.`);
function consoleReplacedByAutoMerge(runDir) {
  let raw;
  try { raw = fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8'); } catch (err) { return !(err && err.code === 'ENOENT'); }
  if (raw.includes('Review Console: terminal decision')) return false;
  return /(?:Fast-lane|Manifesto-authorized) auto-merge: issue #\d+, assess-agent-autonomy verdict auto-merge/.test(raw)
    || BUNDLE_GATE_PASS_RE.test(raw)
    || /Auto-merge: group \[[^\]\n]*\], assess-agent-autonomy verdict auto-merge for every member/.test(raw);
}

// #4387: 'on' | 'other' | 'unknown' — is the main checkout on the integration branch?
// 'unknown' = the probe went unanswered (git-exec.js's isIndeterminate).
function integrationCheckoutState(root, integration) {
  const current = runGit(['branch', '--show-current'], root);
  if (current.failure) return isIndeterminate(current.failure) ? 'unknown' : 'other';
  return current.stdout === integration ? 'on' : 'other';
}

// #1130: gh's MERGED state is a remote fact; the local main checkout may not
// have fast-forwarded to include the merge commit yet. The run dir's tracked
// work/ subtree only reaches the main checkout via that merge, so archiving
// early moves only the gitignored half and strands work/ (the #657 symptom).
// true = merge commit is in local history; false = definitively not (safe to
// retry next pass); null = oid unavailable/malformed — treated by the caller
// as not-yet-verifiable, same skip-and-retry.
//
// #2565: `HEAD` is whatever happens to be checked out in the main checkout —
// not necessarily the integration branch. A checkout parked on some other
// local branch (one tracking `origin/{integration}` under another name, or
// mid-investigation of something unrelated) never advances HEAD to include
// the merge, so this check permanently reported `local-behind-merge` no
// matter how long ago the PR actually merged. `integration`, when the
// caller has it (reconcile/index.js's own policy-resolved branch name),
// targets the local integration-branch ref instead of HEAD, falling back to
// `origin/{integration}` (kept current by mirror-ff.js's own fetch even
// when that branch isn't checked out) when the local ref doesn't have it —
// covering both "not merged yet" and "local ref doesn't exist at all".
// `integration` is optional: omitting it (a standalone caller with no
// branch-name context) keeps checking HEAD exactly as before this fix, and
// a main checkout actually ON the integration branch is unaffected either
// way, since HEAD and `refs/heads/{integration}` then name the same commit.
//
// #4387: on the integration branch itself the origin fallback is wrong. The
// archive's `git mv` runs against this checkout's working tree, so the tracked
// work/ subtree only exists once the local branch has fast-forwarded to the
// merge; origin/{integration} being ahead says nothing about that tree. The
// fallback is for #2565's parked / no-local-ref shapes only: when the main
// checkout is on the integration branch and that branch lacks the merge, the
// answer is false. A detached HEAD names no branch, so it keeps the fallback.
// A dry-run keeps the fallback too: its preview assumes mirror's fast-forward
// succeeds, so origin's ancestry is what it reports; a dirty, diverged or ahead main
// skips in the real pass. An indeterminate branch probe (timeout / spawn failure)
// also answers false — the retryable direction — while an ordinary git error (a git
// too old to know `--show-current`) keeps the fallback.
function localHasMerge(root, mergeCommit, integration, { dryRun = false } = {}) {
  const oid = mergeCommit && typeof mergeCommit.oid === 'string' && /^[0-9a-f]{40}$/.test(mergeCommit.oid)
    ? mergeCommit.oid : null;
  if (!oid) return null;
  if (!integration) {
    const r = runGit(['merge-base', '--is-ancestor', oid, 'HEAD'], root);
    return !r.failure;
  }
  const local = runGit(['merge-base', '--is-ancestor', oid, `refs/heads/${integration}`], root);
  if (!local.failure) return true;
  if (!dryRun && integrationCheckoutState(root, integration) !== 'other') return false;
  // Local ref missing the merge (or missing entirely) — fall back to
  // origin/{integration}, which reconcile's own mirror/fetch step keeps
  // current independent of what's checked out here.
  const upstream = runGit(['merge-base', '--is-ancestor', oid, `origin/${integration}`], root);
  return !upstream.failure;
}

// #4387: the abandoned-interrupted path's twin of localHasMerge. Its shipped evidence
// (checkRunIntegrity) may read origin/{integration}, but the archive's `git mv` runs
// against this checkout's working tree. True = the main checkout is on the integration
// branch (or that probe went unanswered) and the run's branch has not landed on the
// LOCAL integration ref, so the caller skips and retries once mirror fast-forwards.
// False keeps today's behavior: no integration name, no resolvable branch, or a checkout
// parked elsewhere.
function runBehindLocalIntegration(root, branch, integration) {
  if (!integration || !branch) return false;
  if (integrationCheckoutState(root, integration) === 'other') return false;
  // mergedEvidence's own self-branch guard compares against the bare name, which the
  // `refs/heads/` form below defeats; a run on the integration branch itself proves nothing.
  if (branch === integration) return true;
  const evidence = mergedEvidence(root, branch, `refs/heads/${integration}`);
  return evidence !== 'ancestor' && evidence !== 'cherry';
}

// Moves-first, close-last ordering (the reverse of cleanup-procedures.md
// Section B's own step numbering, which assumes a single successful pass
// with no partial-failure recovery need). Marking the run terminal BEFORE
// the moves succeed would make a failed move permanently invisible: this
// module's caller (iterRunDirsWithState) skips any run already `status:
// 'clean'`, so a failure between "mark terminal" and "actually move the
// files" would never be retried. Doing the moves first means a genuine
// failure leaves the run non-terminal and picked up again next pass; the
// fs.existsSync guards below make a retry over an already-partially-moved
// run dir a safe no-op on whatever already succeeded.
// Multi-spec parent run dirs (`multispec-run-dir-layout.md`'s Run directory
// layout) nest one `spec-{N}/` subdirectory per record, each carrying its own
// git-tracked `work/{N}-spec.md` plus its own gitignored
// config.yml/decisions.md/staged/ (`multispec-run-dir-layout.md`: "Each
// spec-{N}/ carries its own config.yml"). A
// single-spec run dir has none of these. Returns [] (not an error) when
// runDir is unreadable — the top-level work/ move below still runs.
function listSpecDirs(runDir) {
  try {
    return fs.readdirSync(runDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith('spec-'))
      .map((e) => e.name);
  } catch {
    return [];
  }
}

// #652: `git mv` physically moves the files and stages the rename before the
// commit runs, so a commit failure (gpgsign requirement, a failing
// pre-commit/commit-msg hook, a lock file, a worktree-always-style policy
// gate) would otherwise strand a staged, uncommitted rename in the shared main
// checkout indefinitely — archiveRunDir's `fs.existsSync` retry guards can
// never fire again once the old path is gone, so no later pass would clean it
// up. Undoing the rename in the index AND on disk leaves the tree exactly as
// this pass found it and restores what those guards look for. Best-effort and
// never throws: a revert failure must still degrade to the caller's reported
// skip, not an unhandled exception (this runs from SessionStart with no
// supervising human). Returns true only when every pair ended back at its
// original path in both index and disk; false means the tree is left partially
// moved, which the caller reports as a distinct reason.
function revertWorkMoves(root, workMoves, env) {
  let fullyReverted = true;
  for (const [src, dest] of workMoves) {
    const reset = runGit(['reset', '--', src, dest], root, { env });
    if (reset.failure) {
      // The index still matches what `git mv` staged (src removed, dest
      // added) — leave the file where `git mv` physically put it too, so
      // disk and index stay mutually consistent (still in the "moved"
      // state, same as the pre-revert bug). Moving it back here would
      // desync disk from an index entry that was never actually unstaged —
      // a worse state than doing nothing, since `git status` would then
      // show a staged addition with no file behind it. The same lock/hook
      // cause that can fail the commit can plausibly also fail this reset.
      fullyReverted = false;
      continue;
    }
    try {
      fs.renameSync(dest, src);
    } catch {
      /* best-effort — the tree may stay partially dirty */
      fullyReverted = false;
    }
  }
  return fullyReverted;
}

// Review finding: the two plain fs.renameSync loops below (gitignored
// content — no git index involved, so revertWorkMoves' git-reset step
// doesn't apply) had no revert-on-failure, unlike the git-tracked workMoves
// loop above — the same partial-move hazard #1103 fixed for `git mv` was
// still reachable here. Best-effort and never throws, matching
// revertWorkMoves' contract; the failed entry itself is never included in
// movedPairs, same reasoning as revertWorkMoves' own failed-pair handling.
function revertPlainMoves(movedPairs) {
  let fullyReverted = true;
  for (const [src, dest] of movedPairs) {
    try {
      fs.renameSync(dest, src);
    } catch {
      fullyReverted = false;
    }
  }
  return fullyReverted;
}

// True only when `targetPath` is a tracked file in `root`'s index right now,
// or — when it names a directory — every file it recursively contains is
// tracked. `git ls-files --error-unmatch` alone is not sufficient for a
// directory: it treats the argument as a pathspec and exits 0 as soon as ONE
// contained file matches the index, even when a sibling file underneath is
// genuinely untracked (empirically verified). A caller about to `git mv` a
// whole directory (the `topStaged` case below) needs "fully tracked," not
// "partially tracked" — so a second check confirms no untracked file exists
// anywhere under targetPath.
function isTracked(root, targetPath, env) {
  const check = runGit(['ls-files', '--error-unmatch', targetPath], root, { env }); // git-path-read: not a path list (exit code only)
  if (check.failure) return false;
  const untracked = runGit(['ls-files', '--others', '--exclude-standard', targetPath], root, { env }); // git-path-read: not a path list (emptiness only)
  return !untracked.failure && !untracked.stdout;
}

// #2816: a `work/` directory left behind by a materialize hard-gate stop
// (the header never landed, so nothing was ever written under it) has
// nothing for `git mv` to move — git itself never tracks an empty
// directory, so `isTracked` above always reads false for one and offers no
// signal to distinguish "empty, nothing to move" from "non-empty but
// untracked" (#953's genuinely refusal-worthy case). Checked in the cheaper
// order: a non-empty `fs.readdirSync` already answers "not this case"
// without needing a git call at all; only a truly empty directory goes on
// to confirm via `git ls-files` that nothing is staged at this path either
// (belt-and-suspenders — an empty directory can't hold a tracked blob, but
// this keeps the check anchored to a real git read rather than a
// filesystem-only assumption). When `dir` is that empty, untracked case,
// removes it (best-effort) and returns true so the caller treats it as
// absent; otherwise leaves it alone and returns false — including for a
// missing or unreadable directory (never throws).
function removeIfEmptyUntrackedDir(root, dir, env) {
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return false;
  }
  if (entries.length !== 0) return false;
  const tracked = runGit(['ls-files', dir], root, { env }); // git-path-read: not a path list (emptiness only)
  if (tracked.failure || tracked.stdout) return false;
  try { fs.rmdirSync(dir); } catch { /* best-effort — already gone, or non-empty for an unexpected reason */ }
  return true;
}

// #1892: a whole-dir `git mv` onto an already-existing, non-empty
// destination is not idempotent (the same ENOTEMPTY class #1713/#1714 fixed
// one level up, for the plain-fs-rename loops) — a `work/` archive twin can
// already exist by the time this runs: a prior partial archival attempt, or
// a merged worktree PR that completed the tracked-header move directly
// (see this file's header comment and #1892's own Gotchas). Every file
// under `dir` (recursively — `work/` normally holds exactly one
// `{n}-spec.md`, but this generalizes rather than assuming that), relative
// paths only. Empty for an unreadable/missing dir — never throws.
function listFilesRecursive(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  let out = [];
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      out = out.concat(listFilesRecursive(abs).map((rel) => path.join(e.name, rel)));
    } else if (e.isFile()) {
      out.push(e.name);
    }
  }
  return out;
}

// `git hash-object` computes a file's blob sha regardless of whether either
// copy is tracked (unlike `git diff`, which needs both sides in the index or
// working tree in a comparable way) — the comparison the twin-resolution
// logic below needs to tell "identical content, safe to dedupe" from
// "genuinely diverged, refuse rather than guess" (the Technical Approach's
// own choice of tool). Null on any failure (unreadable file, no git) — a
// caller treats null as "not provably identical," never as a match.
function fileHashObject(root, filePath, env) {
  const r = runGit(['hash-object', filePath], root, { env });
  if (r.failure) return null;
  const hash = (r.stdout || '').trim();
  return hash || null;
}

// Compares every file under `srcDir` against its counterpart under
// `destDir` (the archive twin). A file missing at the twin path counts as
// differing — it still needs to actually move, not merely be discarded — as
// does a hash-object failure on either side (fail toward "not identical"
// rather than silently treating an unreadable file as a safe dedupe).
// -> { identical: boolean, differing: string[] } (relative paths).
function compareWorkTwin(root, srcDir, destDir, env) {
  const differing = [];
  for (const rel of listFilesRecursive(srcDir)) {
    const srcFile = path.join(srcDir, rel);
    const destFile = path.join(destDir, rel);
    if (!fs.existsSync(destFile)) { differing.push(rel); continue; }
    const srcHash = fileHashObject(root, srcFile, env);
    const destHash = fileHashObject(root, destFile, env);
    if (!srcHash || !destHash || srcHash !== destHash) differing.push(rel);
  }
  return { identical: differing.length === 0, differing };
}

// Resolves an ALREADY-CONFIRMED-identical work twin: the archive copy holds
// the same content, so the live copy is redundant and is removed through git
// (never a plain fs delete) so history stays intact. `git rm` when the
// twin's own copy is already tracked at its path — the ordinary case, since
// every prior archival commits `work/` at the archive path via `git mv` —
// `git mv -f` onto the twin path when the twin copy is untracked (content
// matches, but nothing has staged it there yet). Every resolved file is
// recorded in `resolved` (oldest-first) so a later failure in this same
// batch can be undone via `revertStagedOps` below.
// -> { ok: true, resolved: [{kind, srcFile, destFile}] } |
//    { ok: false, reason, lastError, resolved (partial) }
function resolveIdenticalWorkTwin(root, srcDir, destDir, env) {
  const resolved = [];
  for (const rel of listFilesRecursive(srcDir)) {
    const srcFile = path.join(srcDir, rel);
    const destFile = path.join(destDir, rel);
    if (isTracked(root, destFile, env)) {
      const rm = runGit(['rm', '-q', '--', srcFile], root, { env });
      if (rm.failure) return refusal('work-twin-resolve-failed', { lastError: rm.stderr, hint: rm.stderr || null, resolved });
      resolved.push({ kind: 'twin-rm', srcFile, destFile });
    } else {
      const mv = runGit(['mv', '-f', srcFile, destFile], root, { env });
      if (mv.failure) return refusal('work-twin-resolve-failed', { lastError: mv.stderr, hint: mv.stderr || null, resolved });
      resolved.push({ kind: 'twin-mv', srcFile, destFile });
    }
  }
  return { ok: true, resolved };
}

// One combined undo stack for every git operation `archiveRunDir` stages
// before its single closing commit — plain `git mv` pairs (`kind: 'mv'`,
// `revertWorkMoves`' own pair shape) alongside the per-file twin resolutions
// above (`twin-rm`/`twin-mv`) — so a failure anywhere in the batch (a later
// pair's `git mv`, or the commit itself) can undo everything already staged
// as one LIFO unit, not just the sub-batch that happened to fail. Best-effort
// and never throws, matching every other revert helper in this file; returns
// whether every operation in `ops` ended back at its original state.
function revertStagedOps(root, ops, env) {
  let fullyReverted = true;
  for (const op of [...ops].reverse()) {
    if (op.kind === 'mv') {
      if (!revertWorkMoves(root, [[op.src, op.dest]], env)) fullyReverted = false;
    } else if (op.kind === 'twin-rm') {
      // `git rm` only staged the removal (nothing committed yet) — checking
      // out HEAD's copy restores both the index entry and the working file.
      const co = runGit(['checkout', 'HEAD', '--', op.srcFile], root, { env });
      if (co.failure) fullyReverted = false;
    } else if (op.kind === 'twin-mv') {
      const reset = runGit(['reset', '--', op.srcFile, op.destFile], root, { env });
      if (reset.failure) { fullyReverted = false; continue; }
      try {
        // Pre-op, srcFile and destFile were two independent physical files
        // (identical content, but the twin's copy at destFile already
        // existed on disk before this batch touched anything — that's what
        // made it a twin). `git mv -f` is a single rename: only one physical
        // file survives the forward operation, at destFile. Reverting with
        // a rename back to srcFile would silently delete that pre-existing
        // destFile copy — a `copyFileSync` restores srcFile while leaving
        // destFile exactly as it was before this op, matching the real
        // pre-op state (both files present).
        fs.mkdirSync(path.dirname(op.srcFile), { recursive: true });
        fs.copyFileSync(op.destFile, op.srcFile);
      } catch {
        fullyReverted = false;
      }
    }
  }
  return fullyReverted;
}

// #1892 Deliverable 2: the split state itself — a run dir whose gitignored
// half already archived (a prior pass, or a merged worktree PR that
// completed that half) while its git-tracked `work/` headers are still live.
// The ordinary merged-PR decision never reaches this case: no run-state.json
// survives at the live path once the gitignored half moved, so there is
// nothing to resolve a branch/PR from. Detected whenever the archive twin
// exists AND every entry still live under `dir` is a git-tracked `work/` (or
// `spec-{n}/work/`) path — nothing gitignored remains. Sits beside the
// orphaned-mint classification — same "answer a narrow structural question,
// no I/O beyond what answering it requires" shape.
function isArchivedPendingTrackedMove(root, dir) {
  const runId = path.basename(dir);
  const archiveDir = path.join(root, '.claude-tweaks', 'pipelines', 'archive', runId);
  return fs.existsSync(archiveDir) && isTrackedShellDir(dir);
}

// The paste-ready command a human (or a worktree/PR-driven follow-up) runs
// to complete a split-state archival that this sweep declined to do
// in-process (`worktree-always: true` — see the skip site's own comment for
// why). `bin/hooks.js archive-run --run <dir>` is the existing, documented
// direct-archival verb (hooks.js's own `archive-run` handler already
// supports running from inside a worktree whose tracked content has since
// merged to the main checkout) — reused here rather than inventing a second
// completion path.
function archiveRunCommand(dir) {
  return `node "\${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" archive-run --run "${dir}"`;
}

// #3975: the completion for a clean-twin shell (a run whose archive twin already
// holds a clean run-state, leaving only tracked work/ headers live). One command
// for the whole batch: `archive-tracked-shells.js` enumerates every such shell
// itself and lands them on one housekeeping branch/PR.
function archivedPendingTrackedMoveCommand(root) {
  return `node "\${CLAUDE_PLUGIN_ROOT}/bin/archive-tracked-shells.js" --root "${root}"`;
}

// #3975: true when the live dir's `work/` (and each `spec-*/work/`) differs from
// its archive twin's — such a shell can never be archived in place (archiveRunDir
// would refuse `work-twin-conflict`), so it must not take the pass's in-place slot.
function shellWorkTwinDiffers(root, dir) {
  const archiveDir = path.join(root, '.claude-tweaks', 'pipelines', 'archive', path.basename(dir));
  const pairs = [[path.join(dir, 'work'), path.join(archiveDir, 'work')]];
  for (const specName of listSpecDirs(dir)) {
    pairs.push([path.join(dir, specName, 'work'), path.join(archiveDir, specName, 'work')]);
  }
  const isDir = (p) => lstatType(p).type === 'directory';
  return pairs.some(([src, dest]) => isDir(src) && isDir(dest) && !compareWorkTwin(root, src, dest).identical);
}

// #1811 Deliverable 3: a run dir shaped `{timestamp}-record-{n}[-{m}...]` —
// or, since #4191, `{timestamp}-spec-{n}[-{m}...]` (a multi-spec run, which
// isOrphanedMint skips because its config.yml is present) —
// whose own record number(s) — not a PR — are named in its slug. The one
// case this predicate exists for is a run dir with config.yml but NO
// run-state.json at all (materialize.md's own worktree-first commit never
// landed, or the process died before record-worktree stamped anything):
// every other lifecycle path in this file (the classifier's kinds, the
// branch/by-number probes below) needs SOME evidence out of run-state.json
// or a live worktree to resolve a branch/PR — this shape has neither, so it
// escalates at `structurally-stuck` forever without ever resolving (see this
// record's own filed example, #1811's Original request). Terminal once every
// record in the slug is independently CLOSED — nothing left to build.
const RECORD_SLUG_RE = /-(?:record|spec)-(\d+(?:-\d+)*)$/;

// dir basename -> record numbers named in a `record-{n}[-{m}...]` or
// `spec-{n}[-{m}...]` slug, or null when the basename doesn't match that
// shape (a topic-name run, a `*-tidy-standalone*`/`*-sweep-standalone*` run,
// etc. — none of those are this predicate's concern). Shared with
// runRecordSet's manifest-less path.
function recordNumbersFromSlug(dir) {
  const m = RECORD_SLUG_RE.exec(path.basename(dir));
  if (!m) return null;
  const nums = m[1].split('-').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return nums.length ? nums : null;
}

// #3503: the run's required record ids — what the merged-partial archive guard
// (decideArchiveCore's recordCheck) must see closed before archiving. Manifest
// present with specs: every spec id except a `failed`/`not-run` spec (it never
// completed, so its record is not this run's to close) and a spec carrying a
// deferred-closure entry (the run deliberately withheld its closing keyword).
// No such manifest: the ids named in a `record-{n}`/`spec-{n}[-{m}]` slug,
// minus any with a top-level deferred-closure entry. Neither: null. Integers,
// deduplicated, first-occurrence order — prClosesIssue compares numbers strictly.
// Any manifest spec id that is not a positive-integer string (`abc`, `0x10`,
// `1e3`) yields null too: it is not a GitHub issue number, so closingIssuesReferences
// can never attest it, and the run is left unchecked rather than coerced.
function runRecordSet(dir) {
  const manifest = readManifest(dir);
  const ids = [];
  if (manifest && manifest.multispec.specs.length) {
    const specs = manifest.multispec.specs;
    if (specs.some((spec) => !/^[1-9]\d*$/.test(String(spec.id)))) return null;
    const deferred = readDeferredClosures(dir, specs);
    for (const spec of specs) {
      if (spec.status === 'failed' || spec.status === 'not-run') continue;
      if (deferred.has(String(spec.id))) continue;
      ids.push(Number(spec.id));
    }
    return [...new Set(ids)];
  }
  const m = RECORD_SLUG_RE.exec(path.basename(dir));
  if (!m) return null;
  for (const raw of m[1].split('-')) {
    const n = Number(raw);
    if (readSingleRecordDeferredClosure(dir, n) !== undefined) continue;
    ids.push(n);
  }
  return [...new Set(ids)];
}

// #3503: the manifest spec ids this run still has `pending` or `running`, as
// integers (any id that is not a positive-integer string is dropped, as in
// runRecordSet). [] when there is no manifest. Evidence of in-flight work for
// settleMergedPartial's empty-linkage fallback; runRecordSet is unchanged.
function inFlightRecords(dir) {
  const manifest = readManifest(dir);
  if (!manifest || !manifest.multispec.specs.length) return [];
  return manifest.multispec.specs
    .filter((spec) => (spec.status === 'pending' || spec.status === 'running') && /^[1-9]\d*$/.test(String(spec.id)))
    .map((spec) => Number(spec.id));
}

// { root, dir, state, now, resolveIssueState } -> boolean. `state` must be
// exactly null/undefined (readRunState's own "no run-state.json" answer) —
// a dir that HAS a run-state.json, however stale or malformed, is not this
// shape and is left to the ordinary classifier/branch-resolution path
// instead. Fails closed (false) on ANY unresolved or non-CLOSED record, or a
// gh-absent/network-failure probe on any one of them — never archives a slug
// this predicate could not fully confirm closed.
function isClosedSlugStuck(root, dir, state, now = Date.now(), resolveIssueState = resolveIssueStateByNumber) {
  if (state) return false;
  if (!fs.existsSync(path.join(dir, 'config.yml'))) return false;
  if (!isStaleDir(dir, STRUCTURALLY_STUCK_TTL_MS, now)) return false;
  const nums = recordNumbersFromSlug(dir);
  if (!nums) return false;
  return nums.every((n) => {
    const result = resolveIssueState(root, n);
    return !!(result && typeof result === 'object' && result.state === 'CLOSED');
  });
}

// #1103's own claim-survives-a-failure protection: a git/commit
// subprocess failure (real timing, real locks, a real pre-commit hook)
// can be transient, so its "archiving" claim deliberately survives the
// refusal — a concurrent, unlocked `reconcile` scan racing this same run
// dir moments later still sees a fresh claim and backs off, until
// context.js's own TTL eventually expires it. archiveRunDir's #2816
// `refuseAfterMarker` cleanup must not defeat that: these reason strings
// keep today's survive-on-failure behavior unconditionally (see the
// `#1103 follow-up` comment inside archiveRunDir, and its own pinning test).
const GIT_TIMING_REFUSAL_REASONS = new Set([
  'git-mv-failed', 'git-mv-failed-partial-revert',
  'commit-failed', 'commit-failed-partial-revert',
  'work-twin-resolve-failed', 'work-twin-resolve-failed-partial-revert',
]);

// #3198: decisions.md/events.jsonl are append-only logs that can legitimately
// accumulate across more than one archival pass of the same run id (a race
// where a stale caller recreates runDir after it was already archived, or a
// second reconcile pass observes the same recreated dir) — losing either
// pass's content is never acceptable. Every other entry refuses outright on
// a destination collision instead of silently overwriting real archived
// content (this record's own incident: a recreated run dir's fresh
// run-state.json replaced the real archived one).
const APPEND_ONLY_ARCHIVE_ENTRIES = new Set(['decisions.md', 'events.jsonl']);

class ArchiveDestinationExistsError extends Error {
  constructor(dest) {
    super(`archive destination already exists: ${dest}`);
    this.code = 'ARCHIVE_DEST_EXISTS';
  }
}

// Moves one archive entry from `src` to `dest`. When `dest` already exists:
// an append-only log (APPEND_ONLY_ARCHIVE_ENTRIES) gets src's bytes appended
// onto dest, then src is removed — dest's original content is never
// truncated or replaced. Anything else throws ArchiveDestinationExistsError
// without touching either path, so the caller can refuse cleanly — unless
// `allowOverwrite` is set (run-state.json's own interim "archiving" marker,
// written by this same call before the move loop runs — see
// `runStateDestIsRealPriorArchive` in archiveRunDir), in which case the collision is expected
// and the plain rename proceeds. A real fs failure (permissions, disk full)
// propagates unchanged — callers already catch that for their own
// revert/refusal handling.
function moveArchiveEntry(src, dest, name, { allowOverwrite = false } = {}) {
  if (fs.existsSync(dest) && !allowOverwrite) {
    if (APPEND_ONLY_ARCHIVE_ENTRIES.has(name)) {
      fs.appendFileSync(dest, fs.readFileSync(src));
      fs.unlinkSync(src);
      return { appended: true };
    }
    throw new ArchiveDestinationExistsError(dest);
  }
  fs.renameSync(src, dest);
  return { moved: true };
}

// #3198 review: the move loops' own collision refusal fires only after the
// "archiving" marker has already been merged into archiveDir/run-state.json
// — flipping a real prior archive's terminal status to 'archiving', so the
// NEXT pass reads it as this run's own retryable marker and overwrites it
// with the stale stub after all — and after any earlier append-only entry
// has already been irreversibly appended. Scanning every non-work/ entry
// (top-level and per spec-{N}/) for a refusing collision before anything
// is written makes the refusal leave both trees exactly as found. The
// in-loop checks stay as the backstop for an entry that appears after this
// scan. Returns the first colliding entry's relative name, or null.
function findRefusingArchiveCollision(runDir, archiveDir, runStateDestIsRealPriorArchive) {
  const specDirs = listSpecDirs(runDir);
  const pairs = [['', runDir, archiveDir]];
  for (const specName of specDirs) {
    pairs.push([specName, path.join(runDir, specName), path.join(archiveDir, specName)]);
  }
  for (const [prefix, srcDir, destDir] of pairs) {
    let names;
    try { names = fs.readdirSync(srcDir); } catch { continue; }
    for (const name of names) {
      if (name === 'work' || (prefix === '' && specDirs.includes(name))) continue;
      if (APPEND_ONLY_ARCHIVE_ENTRIES.has(name)) continue;
      if (prefix === '' && name === 'run-state.json' && !runStateDestIsRealPriorArchive) continue;
      if (fs.existsSync(path.join(destDir, name))) return prefix ? path.join(prefix, name) : name;
    }
  }
  return null;
}

// #4330: a plan doc's `**Spec:**` header cites the run's live spec path; once the
// run moves under `archive/` that path dangles. Rewrites, in every
// docs/superpowers/plans/*.md, the live `.claude-tweaks/pipelines/{runId}/` prefix
// on `**Spec:**` header lines to its archive twin, and stages each changed file.
// Only header lines: a plan's prose may cite a live path as an example.
// -> { files: [abs paths staged], originals: Map<abs, original text>, failed?: true }
function repointPlanSpecHeaders(root, runId, env) {
  const plansDir = path.join(root, 'docs', 'superpowers', 'plans');
  const live = `.claude-tweaks/pipelines/${runId}/`;
  const archived = `.claude-tweaks/pipelines/archive/${runId}/`;
  const result = { files: [], originals: new Map() };
  let names;
  try { names = fs.readdirSync(plansDir).filter((n) => n.endsWith('.md')).sort(); } catch { return result; }
  for (const name of names) {
    const file = path.join(plansDir, name);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (!text.includes(live)) continue;
    const next = text.split('\n')
      .map((line) => (line.startsWith('**Spec:**') ? line.split(live).join(archived) : line))
      .join('\n');
    if (next === text) continue;
    result.originals.set(file, text);
    try { fs.writeFileSync(file, next); } catch { result.failed = true; break; }
    if (runGit(['add', '--', file], root, { env }).failure) { result.failed = true; result.files.push(file); break; }
    result.files.push(file);
  }
  return result;
}

// Undo repointPlanSpecHeaders: restore each file's text and unstage it. Best-effort.
function revertPlanRepoints(root, repoint, env) {
  for (const [file, original] of repoint.originals) {
    try { fs.writeFileSync(file, original); } catch { /* best-effort */ }
    runGit(['reset', '--', file], root, { env });
  }
}

// opts.env: the environment every git child inherits (default process.env, as before).
function archiveRunDir(root, runDir, { env } = {}) {
  const runId = path.basename(runDir);
  const archiveDir = path.join(root, '.claude-tweaks', 'pipelines', 'archive', runId);
  // #2816 follow-up: captured before mkdirSync below so `refuseAfterMarker`
  // can tell "this call created archiveDir" from "archiveDir already held
  // real content before this call ever started" (e.g. a prior partial
  // archive attempt's twin — exactly the shape `work-twin-conflict` guards
  // against). Only the former is safe to blanket-`rmSync` on refusal; a
  // pre-existing archiveDir's content did not come from THIS call's
  // `movedEntries`, so an empty `movedEntries` says nothing about whether
  // archiveDir itself is empty.
  const archiveDirPreexisted = fs.existsSync(archiveDir);
  // #3198: captured BEFORE the "archiving" marker write below (which always
  // creates/merges archiveDir/run-state.json) so the later move loop can
  // tell "this call's own marker already sits at the destination" (expected,
  // safe to overwrite with the real file) from "a REAL prior archival's
  // run-state.json is already there" (the actual #3198 collision — must
  // refuse, never silently replaced by a recreated run dir's stub). A
  // surviving `status: 'archiving'` marker from an earlier FAILED attempt at
  // THIS same run (#1103's own claim-survives-a-failure protection) is NOT
  // real prior content — a retry's overwrite of it is the existing,
  // intended behavior, so only a non-'archiving' status (e.g. 'clean', the
  // terminal status a completed archival writes) counts as a real collision.
  let priorArchiveRunState = null;
  if (archiveDirPreexisted) {
    try {
      priorArchiveRunState = JSON.parse(fs.readFileSync(path.join(archiveDir, 'run-state.json'), 'utf8'));
    } catch { /* missing or unreadable — treat as no real prior content */ }
  }
  const runStateDestIsRealPriorArchive = !!(priorArchiveRunState && priorArchiveRunState.status !== 'archiving');
  if (archiveDirPreexisted) {
    const collision = findRefusingArchiveCollision(runDir, archiveDir, runStateDestIsRealPriorArchive);
    if (collision) {
      return refusal('archive-destination-exists', {
        entry: collision,
        hint: `archive destination already exists: ${path.join(archiveDir, collision)}`,
      });
    }
  }
  try {
    fs.mkdirSync(archiveDir, { recursive: true });
  } catch {
    return refusal('mkdir-failed');
  }
  // #1103 follow-up: mkdirSync above is the earliest point a second,
  // concurrent, UNLOCKED `reconcile` invocation (dispatch/tidy's own
  // pre-step, not `reconcile-background`, which holds a lock) could pick the
  // same run dir before this call finishes moving anything. The removed
  // existence-only check (see context.js's comment on the same #1103) used
  // to make that window near-zero; this interim, content-aware, TTL-bounded
  // claim restores that protection without reintroducing the
  // permanently-stranded-on-failure bug the existence-only check caused —
  // context.js's staleness check lets a crashed/failed attempt's claim
  // expire instead of blocking every future archival of this run forever.
  writeRunState(archiveDir, { status: 'archiving', worktree: null }, { env });

  // Collects the actual set of entries this call moves, in move order — so
  // a caller reporting what happened (e.g. hooks.js archive-run's "moved:"
  // lines) reads it from here rather than re-deriving or hardcoding its own
  // guess at the run dir's shape, which is the exact fixed-list drift this
  // function's own enumeration swap (above) exists to eliminate.
  const movedEntries = [];

  // #3721: set once the archive commit lands (see `readArchiveCommit`); a
  // refusal after that point still carries it, because the commit is real.
  let archiveCommit = null;

  // #2816: every refusal below this point runs after the `archiving`
  // marker (writeRunState above) already created `archiveDir` on disk — a
  // structural/content refusal (audit-untracked, tracked-entry, a
  // work-twin content conflict, a readdir/ls-files failure, close-failed)
  // that staged no real move would otherwise leave that half-written
  // archive twin behind forever, with no TTL-expiry mechanism ever
  // reclaiming it (unlike GIT_TIMING_REFUSAL_REASONS above, this class is
  // deterministic — a concurrent attempt would hit the identical refusal
  // regardless of whether the twin survives, so there is no race left to
  // protect). Wrap every such return: when nothing has landed in
  // `movedEntries` yet by the time this fires, AND this call is the one
  // that created `archiveDir` in the first place (`!archiveDirPreexisted`),
  // remove the twin and leave the filesystem exactly as this call found it.
  // Once `movedEntries` is non-empty, some content genuinely lives at
  // `archiveDir` now — a later refusal must not delete that, even though a
  // fully-reverted one may have left mkdir'd (empty) spec subdirectories
  // behind, which is cosmetic, not a stray archive twin. And when
  // `archiveDirPreexisted` is true — a prior partial-archive attempt (or a
  // genuine, pre-existing archive twin, exactly `work-twin-conflict`'s own
  // case) already put real content at `archiveDir` before this call ever
  // ran — an empty `movedEntries` this call built says nothing about
  // whether `archiveDir` itself is empty; blanket-deleting it would destroy
  // content this call never created and cannot safely diagnose as
  // disposable. That case is left exactly as every refusal left it
  // pre-#2816: refused, `archiveDir` untouched.
  function refuseAfterMarker(reason, extra) {
    if (!archiveDirPreexisted && movedEntries.length === 0 && !GIT_TIMING_REFUSAL_REASONS.has(reason)) {
      try { fs.rmSync(archiveDir, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
    return archiveCommit ? { ...refusal(reason, extra), commit: archiveCommit } : refusal(reason, extra);
  }

  // #5555: the run's state before the move — the status decides whether this
  // close owes a timing.json (a run close-run already closed has one), and the
  // worktree it names is kept as worktreeAtClose for the token pass.
  const preMoveState = readRunState(runDir) || {};

  const specDirs = listSpecDirs(runDir);

  // Every git-tracked work/ subtree — the top-level one (single-spec
  // layout) and one per spec-{N}/ subdirectory (multi-spec parent layout,
  // #593) — moves via `git mv` in one batch, then one commit covers all of
  // them. `work/` is deliberately git-tracked (materialize.md, "committed
  // during the run and archived on the branch at wrap-up, never gitignored")
  // while the archive path itself is gitignored, so a plain mv + git add
  // would register as a deletion; a multi-spec parent whose spec-{N}/work/
  // subtrees were previously left out of this move is exactly the bug this
  // fixes — they used to survive
  // untouched at the pre-archive path and resurrect on the next checkout,
  // same mechanism as the top-level case the rest of this function already
  // handled.
  const workMoves = [];
  // #1892: entries whose destination already exists (a pre-existing archive
  // twin) never join `workMoves` — a whole-dir `git mv` onto a non-empty
  // destination is not idempotent. Each is instead diffed via
  // `compareWorkTwin`: identical content queues here for per-file
  // `git rm`/`git mv -f` resolution below; a genuine content difference
  // aborts the whole archival immediately (`work-twin-conflict`, moves
  // nothing) rather than guessing which copy is canonical.
  const twinPlan = [];
  // #1323: `runDir` can itself already equal its own `archiveDir` (a caller
  // passing an already-archived path as `runDir`
  // directly, where `path.basename` round-trips to the same archive twin).
  // `topWork === topWorkDest` there, and comparing a directory against
  // itself trivially reads "identical," which would route straight into
  // `resolveIdenticalWorkTwin`'s `git rm` — destroying the only copy. Twin
  // detection only applies when the destination is a genuinely different,
  // pre-existing path; the same-path case falls through to the ordinary
  // `workMoves` `git mv`, which git itself refuses ("can not move directory
  // into itself") — the pre-existing, correct behavior for that case.
  //
  // #2816: an empty, untracked `work/` (a materialize hard-gate stop's
  // mkdir with nothing ever written under it) has nothing to `git mv` —
  // `removeIfEmptyUntrackedDir` removes it on disk so it is never queued
  // into `workMoves`/`twinPlan`. A non-empty untracked `work/` (#953) falls
  // through unchanged to the twin/workMoves classification below.
  const topWork = path.join(runDir, 'work');
  if (fs.existsSync(topWork) && !removeIfEmptyUntrackedDir(root, topWork, env)) {
    const topWorkDest = path.join(archiveDir, 'work');
    if (path.resolve(topWork) !== path.resolve(topWorkDest) && fs.existsSync(topWorkDest)) {
      const twin = compareWorkTwin(root, topWork, topWorkDest, env);
      if (!twin.identical) {
        return refuseAfterMarker('work-twin-conflict', {
          conflict: { src: topWork, dest: topWorkDest, differing: twin.differing },
        });
      }
      twinPlan.push([topWork, topWorkDest]);
    } else {
      workMoves.push([topWork, topWorkDest]);
    }
  }
  // #1493/#1494: a `*-tidy-standalone*` (or, since sweep's shared run dir,
  // `*-sweep-standalone*` — sweep's Step 1 runs tidy inside it) run dir's own
  // audit files (SKILL.md's pr-first Step 7.5 addition, `.gitignore`'s
  // matching carve-out) are git-tracked the same way `work/` always has
  // been — never spec-{N}/-nested (neither shape is ever a multi-spec
  // parent), so this joins the top-level `workMoves` batch only, not the
  // per-spec loop below. Without this, the tracked-entry guard a few lines
  // down would refuse to archive every tidy-standalone/sweep-standalone run
  // forever, since it treats any tracked path outside `work/` as the #593
  // corruption hazard. Folding these into the same `git mv` + single-commit
  // batch as `work/` means the guard never even sees them (they're already
  // moved out of `runDir` by the time it runs) — a genuinely stray tracked
  // file elsewhere in the run dir still refuses exactly as before.
  // #1493/#1494's own comment above documents the assumption this block
  // relies on ("git-tracked the same way work/ always has been") — but
  // unlike work/, which materialize.md guarantees is tracked before archival
  // is ever attempted, a standalone run's decisions.md/report.md/staged only
  // becomes tracked once its worktree copy (SKILL.md's pr-first Step 7.5)
  // has merged AND this checkout has pulled that merge. Between "exists on
  // disk" and "tracked here," there is a real, documented window
  // ("$RUN_ROOT's copies stay authoritative until merge lands the trail on
  // the integration branch" — SKILL.md) where these files are genuinely
  // untracked. `git mv` on an untracked source fails outright (`fatal: not
  // under version control` — verified directly, not assumed), so treating
  // "exists" as "safe to git mv" here — as the code did before this guard —
  // reliably hits that failure, and the failure+revert path two `git mv`
  // calls above shares with `work/` was never built for a source that was
  // never staged in the first place: a later, unrelated `git clean` sweeping
  // the working tree can permanently lose an untracked file sitting wherever
  // that revert left it. Never git-mv an untracked audit file — check first.
  const untrackedAuditFiles = [];
  if (/-(tidy|sweep)-standalone/.test(runId)) {
    // 'staged' folded into the same iterated list as the two audit files —
    // the join/isTracked/push-or-flag logic is identical regardless of
    // whether the entry names a file or (staged's case) a directory.
    for (const auditFile of ['decisions.md', 'report.md', 'staged']) {
      const src = path.join(runDir, auditFile);
      if (!fs.existsSync(src)) continue;
      if (isTracked(root, src, env)) workMoves.push([src, path.join(archiveDir, auditFile)]);
      else untrackedAuditFiles.push(auditFile);
    }
  }
  // Refuse the whole archival rather than proceeding with a partial batch —
  // moving `work/`/events.jsonl/run-state.json while leaving decisions.md
  // behind, still at its original (soon-to-be-archived) directory, is a
  // confusing half-migrated state with no clean recovery path. The operator
  // action is unambiguous and self-resolving: sync this checkout with
  // origin (the merge that tracks these files may already be sitting there
  // unpulled — exactly what happened in practice, #1494's follow-up), or
  // recognize the content never made it into any commit and needs re-filing.
  if (untrackedAuditFiles.length) {
    return refuseAfterMarker('audit-untracked', {
      untrackedAuditFiles,
      hint: `(${untrackedAuditFiles.join(', ')} exist here but are not tracked by this checkout's git index). `
        + 'A pr-first standalone run\'s decisions.md/report.md/staged only become tracked once their worktree '
        + 'copy has merged AND this checkout has pulled that merge — sync this checkout with origin (git pull, '
        + 'or reconcile\'s own mirror-ff) and retry. If no such merge exists (the content was never committed '
        + 'anywhere), it is not recoverable from git history — re-run whatever produced it.',
    });
  }
  for (const specName of specDirs) {
    const specWork = path.join(runDir, specName, 'work');
    if (!fs.existsSync(specWork)) continue;
    // #2816: same empty-untracked-directory treatment as topWork above,
    // for the multi-spec-parent shape of the identical materialize
    // hard-gate-stop leftover.
    if (removeIfEmptyUntrackedDir(root, specWork, env)) continue;
    const specArchiveDir = path.join(archiveDir, specName);
    try {
      fs.mkdirSync(specArchiveDir, { recursive: true });
    } catch {
      return refuseAfterMarker('mkdir-failed');
    }
    const specWorkDest = path.join(specArchiveDir, 'work');
    // #1323: same same-path guard as topWork above.
    if (path.resolve(specWork) !== path.resolve(specWorkDest) && fs.existsSync(specWorkDest)) {
      const twin = compareWorkTwin(root, specWork, specWorkDest, env);
      if (!twin.identical) {
        return refuseAfterMarker('work-twin-conflict', {
          conflict: { src: specWork, dest: specWorkDest, differing: twin.differing },
        });
      }
      twinPlan.push([specWork, specWorkDest]);
    } else {
      workMoves.push([specWork, specWorkDest]);
    }
  }
  if (workMoves.length || twinPlan.length) {
    // One combined undo unit for everything staged below (twin resolutions
    // AND plain `git mv` pairs) — a failure on e.g. the 2nd of 3 `git mv`
    // pairs, or the closing commit itself, reverts every op already staged
    // in this pass, oldest-last (revertStagedOps' own LIFO order), never
    // just the sub-batch that happened to fail.
    const stagedOps = [];
    for (const [src, dest] of twinPlan) {
      const result = resolveIdenticalWorkTwin(root, src, dest, env);
      stagedOps.push(...result.resolved);
      if (!result.ok) {
        const fullyReverted = revertStagedOps(root, stagedOps, env);
        return refuseAfterMarker(fullyReverted ? result.reason : 'work-twin-resolve-failed-partial-revert', {
          lastError: result.lastError,
          hint: result.lastError || null,
        });
      }
      // `resolveIdenticalWorkTwin` already removed every file under `src`
      // (via `git rm`/`git mv -f`) — the directory itself is not a git
      // object, so it's just an empty leftover on disk now.
      try { fs.rmdirSync(src); } catch { /* best-effort — non-empty for an unexpected reason, or already gone */ }
      movedEntries.push(path.relative(runDir, src));
    }
    // Pairs that succeeded before a later pair's `git mv` fails mid-loop —
    // recorded in the same `stagedOps` unit as the twin resolutions above
    // (assumed not mutated on a mid-operation failure — `git mv` renames on
    // disk before it writes the index, so a failure partway through its own
    // operation could in principle leave the file physically moved with the
    // index untouched; treated as "not moved" rather than attempting a
    // revert against an unknown partial state). Same partial-revert
    // reasoning as the commit-failure branch below, applied one loop
    // iteration earlier.
    for (const [src, dest] of workMoves) {
      const mv = runGit(['mv', src, dest], root, { env });
      if (mv.failure) {
        const fullyReverted = revertStagedOps(root, stagedOps, env);
        const reason = fullyReverted ? 'git-mv-failed' : 'git-mv-failed-partial-revert';
        return refuseAfterMarker(reason, { lastError: mv.stderr, hint: mv.stderr || null });
      }
      stagedOps.push({ kind: 'mv', src, dest });
      movedEntries.push(path.relative(runDir, src));
    }
    // The git mv/rm above only stage the change — this check runs headlessly
    // (SessionStart, dispatch's queue pull) with no interactive session
    // guaranteed to commit anything afterward, so an uncommitted change
    // would otherwise sit in the shared main checkout's index indefinitely.
    // #2241: scoped to exactly the paths this call staged (every workMoves
    // src/dest pair — the work/ rename(s) plus, on a tidy/sweep-standalone
    // run, the audit files folded into the same batch above) via a `--`
    // pathspec, so `git commit` picks only those changes out of the index
    // rather than sweeping whatever else a human or sibling session happens
    // to have staged in this shared main checkout at the same moment.
    // #3975: a twin-only archival (workMoves empty) must still name the twin
    // paths it staged — an empty pathspec after `--` commits the whole index.
    // #4330: the plan docs citing this run's live spec path are repointed in the same commit.
    const repoint = repointPlanSpecHeaders(root, runId, env);
    if (repoint.failed) {
      revertPlanRepoints(root, repoint, env);
      const fullyReverted = revertStagedOps(root, stagedOps, env);
      return refuseAfterMarker(fullyReverted ? 'plan-repoint-failed' : 'plan-repoint-failed-partial-revert');
    }
    const commitPaths = [
      ...repoint.files,
      ...workMoves.flatMap(([src, dest]) => [src, dest]),
      ...stagedOps.flatMap((op) => {
        if (op.kind === 'twin-rm') return [op.srcFile];
        if (op.kind === 'twin-mv') return [op.srcFile, op.destFile];
        return [];
      }),
    ];
    const commit = commitGit(['commit', '-m', archiveCommitSubject(runId), '--', ...commitPaths], root, { env });
    if (commit.failure) {
      // A partial revert (some ops' `git reset`/`git checkout` or disk move
      // failed) is a distinct outcome from a clean one: the retry guard
      // below keys on `fs.existsSync(workSrc)`, which only sees a pair again
      // once it's genuinely back at its original path.
      // `commit-failed-partial-revert` makes that distinction visible to
      // callers/logs rather than collapsing both into the same reason
      // string.
      revertPlanRepoints(root, repoint, env);
      const fullyReverted = revertStagedOps(root, stagedOps, env);
      return refuseAfterMarker(fullyReverted ? 'commit-failed' : 'commit-failed-partial-revert');
    }
    archiveCommit = readArchiveCommit(root, runId, (args, cwd) => runGit(args, cwd, { env }));
  }

  // Tracked-entry guard: a git-tracked file in the run dir outside work/
  // would otherwise be silently fs.renameSync'd (moved, not `git mv`'d) —
  // the tracked blob would still point at the OLD path, corrupting history.
  // #593 documents this class. work/ itself is already git-mv'd above — and,
  // for a `*-tidy-standalone*` run, so are `decisions.md`/`report.md`/`staged/`
  // (the workMoves batch above), so `git ls-files runDir` no longer finds them
  // here and this guard never sees them. Any OTHER tracked path — a stray
  // tracked file this function doesn't know how to move, on either a
  // tidy-standalone run or any other — still refuses exactly as before.
  if (fs.existsSync(runDir)) {
    const lsFiles = runGit(['ls-files', '-z', '--', runDir], root, { raw: true, env });
    if (lsFiles.failure) return refuseAfterMarker('ls-files-failed');
    const workDir = path.join(runDir, 'work');
    const trackedOutsideWork = splitNul(lsFiles.stdout)
      .map((p) => path.join(root, p))
      .filter((abs) => path.relative(runDir, abs) !== '' && !isPathContained(abs, workDir, { orEqual: true }));
    if (trackedOutsideWork.length > 0) {
      return refuseAfterMarker('tracked-entry');
    }

    // TOCTOU: runDir could be deleted between the fs.existsSync(runDir) guard
    // above and this read (review finding #902) — readdirSync would
    // otherwise throw uncaught, propagating past every caller's own
    // {ok, reason} contract (hooks.js's archive-run verb has no catch of
    // its own around this call).
    let entries;
    try {
      entries = fs.readdirSync(runDir);
    } catch {
      return refuseAfterMarker('readdir-failed');
    }
    // spec-{N}/ dirs are excluded here — their archive twins may already
    // exist (created by the workMoves batch above), so a whole-dir rename
    // would fail ENOTEMPTY; their contents move entry-by-entry in the
    // dedicated spec loop below instead.
    const movedThisPass = [];
    // An append (moveArchiveEntry's append-only path) unlinks its src — it
    // cannot be reverted, so a later refusal in this pass is never "fully
    // reverted" once one has happened.
    let appendedThisPass = false;
    for (const name of entries.filter((n) => n !== 'work' && !specDirs.includes(n))) {
      const src = path.join(runDir, name);
      if (!fs.existsSync(src)) continue;
      const dest = path.join(archiveDir, name);
      let outcome;
      try {
        outcome = moveArchiveEntry(src, dest, name, {
          allowOverwrite: name === 'run-state.json' && !runStateDestIsRealPriorArchive,
        });
      } catch (err) {
        const fullyReverted = revertPlainMoves(movedThisPass) && !appendedThisPass;
        if (err instanceof ArchiveDestinationExistsError) {
          const reason = fullyReverted ? 'archive-destination-exists' : 'archive-destination-exists-partial-revert';
          return refuseAfterMarker(reason, { entry: name, hint: err.message });
        }
        const reason = fullyReverted ? 'move-failed' : 'move-failed-partial-revert';
        return refuseAfterMarker(reason, {
          lastError: err && err.message,
          hint: reason === 'move-failed' ? ((err && err.message) || null) : null,
        });
      }
      if (outcome.moved) movedThisPass.push([src, dest]);
      else appendedThisPass = true;
      movedEntries.push(name);
    }
  }

  // Each spec-{N}/ subdirectory's own gitignored content moves the same
  // way, into its archive twin created above — then the now-empty
  // spec-{N}/ itself is removed, mirroring the top-level cleanup below.
  for (const specName of specDirs) {
    const specDir = path.join(runDir, specName);
    const specArchiveDir = path.join(archiveDir, specName);
    // Enumerated, never a fixed list — the same #662/#902 drift class the
    // top-level loop above eliminated: a fixed list here would strand any
    // spec-level file outside it (e.g. engine-state.json), leaving specDir
    // non-empty so the rmdir below silently fails and the half-archived
    // spec dir resurfaces forever. work/ is already git-mv'd above.
    if (!fs.existsSync(specDir)) continue;
    let specEntries;
    try {
      specEntries = fs.readdirSync(specDir);
    } catch {
      return refuseAfterMarker('readdir-failed');
    }
    const specRemaining = specEntries.filter((n) => n !== 'work');
    if (specRemaining.length) {
      // Created once per spec dir rather than once per entry — recursive
      // mkdirSync is idempotent either way, so this only drops redundant
      // syscalls, and only runs at all when there's something to move here
      // (it may already exist from the workMoves batch above).
      try {
        fs.mkdirSync(specArchiveDir, { recursive: true });
      } catch (err) {
        return refuseAfterMarker('move-failed', { lastError: err && err.message, hint: (err && err.message) || null });
      }
    }
    const specMovedThisPass = [];
    let specAppendedThisPass = false; // same non-revertible-append rule as the top-level loop

    for (const name of specRemaining) {
      const src = path.join(specDir, name);
      if (!fs.existsSync(src)) continue;
      const dest = path.join(specArchiveDir, name);
      let outcome;
      try {
        outcome = moveArchiveEntry(src, dest, name);
      } catch (err) {
        const fullyReverted = revertPlainMoves(specMovedThisPass) && !specAppendedThisPass;
        if (err instanceof ArchiveDestinationExistsError) {
          const reason = fullyReverted ? 'archive-destination-exists' : 'archive-destination-exists-partial-revert';
          return refuseAfterMarker(reason, { entry: path.join(specName, name), hint: err.message });
        }
        const reason = fullyReverted ? 'move-failed' : 'move-failed-partial-revert';
        return refuseAfterMarker(reason, {
          lastError: err && err.message,
          hint: reason === 'move-failed' ? ((err && err.message) || null) : null,
        });
      }
      if (outcome.moved) specMovedThisPass.push([src, dest]);
      else specAppendedThisPass = true;
      movedEntries.push(path.join(specName, name));
    }
    try {
      fs.rmdirSync(specDir);
    } catch {
      /* best-effort — non-empty for an unexpected reason, or already gone */
    }
  }

  // run-state.json moved above, so finalize the terminal state at its new
  // (archived) location, not the original runDir — writeRunState reads and
  // preserves whatever state already moved there.
  const wtAtClose = priorWorktree(preMoveState);
  const result = writeRunState(archiveDir, wtAtClose
    ? { status: 'clean', worktree: null, worktreeAtClose: wtAtClose }
    : { status: 'clean', worktree: null }, { env });
  if (!result) return refuseAfterMarker('close-failed');

  // Late-write guard (#990 — reproduced live during #893's own wrap-up even
  // with #902's dynamic enumeration already in place): the top-level
  // readdirSync above (and each spec dir's own readdirSync in the loop
  // above) is a one-time snapshot. A write landing in the run dir after that
  // snapshot but before the rmdirSync below — e.g. `wrap-up-engine.js
  // record`'s write to engine-state.json outrunning this call in some
  // multi-process ordering — is invisible to the entries this function has
  // already iterated, so it would otherwise sit unmoved and defeat the
  // rmdirSync (ENOTEMPTY, swallowed by the best-effort catch below),
  // orphaning it in the live run dir forever. Re-snapshot immediately before
  // the removal attempt and sweep any straggler that appeared in the gap —
  // gitignored content only, the same renameSync the top-level loop above
  // uses (the tracked-entry guard above already refused a git-tracked
  // stray, so nothing reaching this point is git-tracked).
  if (fs.existsSync(runDir)) {
    let stragglers;
    try {
      stragglers = fs.readdirSync(runDir);
    } catch {
      stragglers = [];
    }
    for (const name of stragglers) {
      const src = path.join(runDir, name);
      if (!fs.existsSync(src)) continue;
      const dest = path.join(archiveDir, name);
      try {
        moveArchiveEntry(src, dest, name, {
          allowOverwrite: name === 'run-state.json' && !runStateDestIsRealPriorArchive,
        });
        movedEntries.push(name);
      } catch {
        /* best-effort — leave it on disk for the next archival pass to
           retry rather than fail this whole call over a residual
           straggler; the rmdirSync below naturally stays a no-op then.
           Covers both a real move failure and a non-append-only collision
           (#3198) — either way, nothing here should destroy existing
           archive content or block the rest of this call. */
      }
    }
  }

  // #5555: phase rows inline (no transcript read), token totals in a detached
  // pass. A run already clean was closed by close-run, which wrote its own.
  // Runs after the straggler sweep so a late events.jsonl line is in the rows
  // and a straggler timing.json never collides with this write.
  if (preMoveState.status !== 'clean') {
    try {
      const timing = require('../timing/at-close');
      timing.writePhaseTimingSync(archiveDir);
      timing.spawnTokenPass(archiveDir, { env });
    } catch (err) {
      // The shared fallback writer needs only log-decision/append.js, so this catch
      // does not depend on at-close having loaded.
      try { require('../log-decision/timing-skip').logTimingFailure(archiveDir, 'timing at close failed', err); } catch { /* a failed trace line never fails the archive */ }
    }
  }

  // runDir is empty now (everything moved out) — remove it so a future
  // iterRunDirsWithState pass doesn't re-yield a directory with no
  // run-state.json to read (readRunState returns null there, which is NOT
  // status: 'clean' and would otherwise resurface this run forever).
  try {
    fs.rmdirSync(runDir);
  } catch {
    /* best-effort — non-empty for an unexpected reason, or already gone */
  }

  return { ok: true, movedEntries, ...(archiveCommit ? { commit: archiveCommit } : {}) };
}

// #1613: how long a run dir can sit in a "structurally stuck" skip reason
// (no-worktree/no-branch/no-pr) before this sweep starts tracking it toward
// escalation. Deliberately NOT ORPHAN_MINT_TTL_MS (24h — tuned for a
// pre-Manifesto mint that should resolve same-day or is abandoned) or
// ADHOC_SUPERSEDED_TTL_MS (30 days — tuned for "worktree gone, session
// definitely over"). This case sits between the two: the dir IS adopted
// (has config.yml) and no-worktree/no-branch/no-pr is the ordinary state
// for every run dir between mint and PR-merge — flagging it too eagerly
// would flood escalateResidue with false positives on perfectly healthy,
// still-in-review work (Deliverable 2's own warning). What actually gates
// this, though, isn't "how long can a build take" but the dir's own
// mtime — a run genuinely being worked (commits, decisions.md appends,
// work/ materializations) keeps touching its own directory, so a dir that
// has sat completely untouched for a full week is a much safer signal of
// abandonment than a build-duration estimate would be. A week also gives
// #1290's own archive-twin shape (still unbuilt as of this record — see
// this file's orphaned-mint classification, which has no twin check yet)
// ample margin once that lands, without needing its own separate constant.
const STRUCTURALLY_STUCK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Skip reasons that might indicate a run dir stuck without external help,
// as opposed to a benign, transient in-flight state. 'console-unresolved'/
// 'console-residue' (#3949; a human acknowledges it)/'console-never-rendered'/'local-behind-merge'/'merge-commit-unknown' are
// deliberately excluded — each already has its own clear resolution path
// (a human answering a console, a local fetch catching up — or, for
// 'local-behind-merge' on a main checkout that is dirty or diverged, a human
// fixing that checkout so mirror's fast-forward can land, #4387) that doesn't
// need this generic staleness backstop. 'console-never-rendered-pr-closed'
// (#2231) is one exception carved out of that exclusion: it fires only
// when the by-number fallback below confirms the run's PR is CLOSED
// (never merged) — at that point nothing drives the run's pipeline to
// wrap-up anymore, so no console will ever render, and the plain
// 'console-never-rendered' reason's "a human eventually answers it"
// rationale does not apply. The MERGED sub-case of that same fallback
// (and of the ordinary branch-joined path) archives when staged/ holds
// nothing pending (#3249). Plain, untracked 'console-never-rendered' stays
// for unknown staged state. When a merged run's staged/ holds pending items,
// the reason is 'console-never-rendered-staged-pending' (#3297), which is
// tracked: the fast-lane short-circuit writes no console, so none will ever
// render and only a human can converge it.
// 'merged-partial' (#3503) is tracked because a run whose merged PR left a
// record unclosed is waiting on a later PR; it must escalate rather than
// freeze, and the 7-day TTL keeps a legitimately split run quiet meanwhile.
// 'no-repo-slug' (#3503) is tracked because it never self-resolves: a repo whose
// GitHub remote is not named `origin` leaves every numeric-slug run unverifiable.
// With no repo slug the escalation issue itself cannot be filed (escalate-residue's
// findOrCreateIssue returns 'escalation-failed'), so for this reason the tracking
// only surfaces the run in the residue summary's stuck count.
// 'unknown-host' (#4794) is tracked on the same grounds: it never self-resolves (the user must export
// `GH_HOST` or fix the origin). Its escalation goes through the `{ refusal }` residue repo, which
// files nothing and calls no gh, so the tracking only surfaces the run in the residue summary too.
// 'pr-not-found' (#3543) is also tracked: a stamped pr.number that GitHub
// confirms names no PR will never resolve without a human (fix or clear the
// stamp), and the by-number lookup deliberately never falls back to the
// branch (#3416), so the skip would otherwise repeat silently forever.
// 'network-failure' stays excluded — a long genuine outage must not page.
// 'tiebreak-coverage-missing' and 'tiebreak-artifact-invalid' (#3945) are
// tracked: a findings artifact with an uncovered or unreadable entry never
// self-resolves, only a re-run of the findings writer and tiebreak (or deleting
// a pre-tiebreak artifact) converges it.
// 'cant-tell-unfiled' (#4171) is tracked on the same grounds: an auto-merge run
// with no console never gets its can't-tell findings filed on its own — only a
// human running the Can't-tell filings step (or writing a resolved console.json)
// converges it.
const STRUCTURALLY_STUCK_REASONS = new Set([
  'no-worktree', 'no-branch', 'no-pr', 'console-never-rendered-pr-closed', 'console-never-rendered-staged-pending',
  'pr-not-found', 'merged-partial', 'no-repo-slug', 'tiebreak-coverage-missing', 'tiebreak-artifact-invalid',
  'cant-tell-unfiled', 'unknown-host',
]);

// #1732: scopes classifyRunDir to its one kind with `kinds: ['structurally-stuck']`.
// Pure except for the one mtime stat classifyRunDir performs.
function isStructurallyStuck(dir, reason, now = Date.now()) {
  return classifyRunDir({ dir, skipReason: reason, kinds: ['structurally-stuck'] }, now).kind === 'structurally-stuck';
}

// #1732: the single classifier for every mtime/recency lifecycle kind: the
// four TTL kinds plus structurally-stuck, one first-match list evaluated in
// CLASSIFY_ORDER: orphaned-mint -> abandoned-interrupted -> adhoc-superseded
// -> adhoc-session-ended -> structurally-stuck -> none.
//
// `ctx.kinds` scopes evaluation to a subset (in the order given), and every
// caller passes one: the main loop its four kinds, its companion re-classify
// two, isStructurallyStuck one. A scoped call answers exactly the question it
// asks, unaffected by whether the same dir would ALSO match some OTHER kind
// earlier in CLASSIFY_ORDER. The merged-PR decision is decideArchiveCore's,
// called by archiveMergedRun and byNumberRecordSkip, and is never routed
// through the classifier.
//
// I/O-free apart from the one mtime stat (via isStaleDir) and the one
// events.jsonl read (via ownEventRecency) that the mtime-based kinds and
// abandoned-interrupted's recency check respectively need — plus
// abandoned-interrupted's injectable `runVerdict` (#4421, default
// defaultRunVerdict: runLiveness, which spawns `ps` and reads state, events and
// git), evaluated only after its cheap guards (status, own session, readable
// events.jsonl, silence past the 24h floor) — and the
// `adhoc-session-ended` kind's own I/O: it reads run-state.json (the ad-hoc
// stamp, and the own-session guard when `state` is not passed), does a
// realpath, and calls the injectable `liveness` function (which spawns `ps`
// and reads events), evaluated LAST after every cheap gate. Every other
// input (state, worktrees, sessionId, skipReason) is pre-computed by the
// caller, per this file's own Gotchas. The abandoned-interrupted kind's
// `checkRunIntegrity` shipped-unclosed companion gate is deliberately excluded
// from this function entirely: it stays a call-site-only decision so the
// `explicit: true` archival path's justification is never silently folded into
// a kind this function alone decided.
//
// -> { kind: 'orphaned-mint'|'abandoned-interrupted'|'adhoc-superseded'|
//            'adhoc-session-ended'|'structurally-stuck'|'none',
//      ttlMs: number|null, evidence: object }
const CLASSIFY_ORDER = ['orphaned-mint', 'abandoned-interrupted', 'adhoc-superseded', 'adhoc-session-ended', 'structurally-stuck'];

function classifyRunDir(ctx, now = Date.now()) {
  const {
    dir, state, worktrees, sessionId, skipReason, kinds, liveness = adHocSessionLiveness, runVerdict = defaultRunVerdict,
  } = ctx;
  const order = kinds || CLASSIFY_ORDER;

  for (const kind of order) {
    if (kind === 'orphaned-mint') {
      // A minted run dir that never got adopted: no config.yml (flow's
      // Manifesto is what writes it), not an ad-hoc-standalone mint (that
      // check reads run-state.json for corroboration, #1604), and older than
      // the grace window. No I/O beyond what answering the question requires.
      if (dir && !fs.existsSync(path.join(dir, 'config.yml')) && !isAdHocStandaloneMint(dir)
        && isStaleDir(dir, ORPHAN_MINT_TTL_MS, now)) {
        return { kind: 'orphaned-mint', ttlMs: ORPHAN_MINT_TTL_MS, evidence: {} };
      }
    } else if (kind === 'abandoned-interrupted') {
      // The ownership half of the criterion, inverted from close-run-state.js's
      // `foreignOwner`: that check asks "does a DIFFERENT session own this?" to
      // refuse a close; here the same comparison answers "is this session's own
      // run?" — if it is, we are that session and the run is by definition alive, so
      // never auto-close it. A run owned by nobody, or by some other session, is a
      // candidate only if it ALSO clears the run-liveness verdict (#4421): silence past
      // the 24 h floor with a `dead` verdict, or past 72 h with an `unknown` verdict and
      // no live probe positive. Both halves must hold; neither alone is evidence.
      //
      // Honest scope of this ownership half: it only ever engages when BOTH
      // `state.sessionId` and `sessionId` are non-null. `sessionId` is reliably
      // present when this runs off the Bash-invoked `reconcile` subcommand (the
      // calling shell's own `CLAUDE_CODE_SESSION_ID` — see the module default
      // below), but is `null` in the path that actually matters most: the
      // SessionStart-triggered background pass (`reconcile-background`, a detached
      // child process spawned with no stdin), where no session id is ever threaded
      // in. There, this half of the criterion never fires — it is not "the"
      // protection, it is an ADDITIONAL guard that only engages when a session id
      // happens to be known. The substantive protection for every caller, known
      // session id or not, is the run-liveness verdict (`ctx.runVerdict`, #4421) plus
      // its silence floors — 24h (`STALE_INTERRUPTED_TTL_MS`) for `dead`, 72h
      // (`LEGACY_DEAD_MS`) for `unknown` with no live positive — and, at the call
      // site, the `shipped-unclosed` evidence gate from `checkRunIntegrity`, which
      // stays call-site-only (see the header above). `ownEventRecency`
      // (run-liveness/probes.js) is the one reader of the events log.
      if (state && state.status === 'interrupted') {
        const owner = typeof state.sessionId === 'string' && state.sessionId ? state.sessionId : null;
        const ownLive = !!(owner && sessionId && owner === sessionId); // our own live run
        if (!ownLive) {
          // An unreadable/absent events.jsonl is UNKNOWN evidence of
          // activity, not proof of staleness — fail toward not-abandoned
          // rather than collapsing "we can't tell" into "definitely idle".
          const { readable, lastOwnMs: last } = ownEventRecency(dir);
          // #4421: silence runs from the last own event, else the run id's own
          // timestamp; with neither there is no reference time and the run is
          // never abandoned. The liveness verdict is asked only past the 24h
          // floor (it spawns processes) and only ever ADDS a requirement: a
          // dead verdict with no probe error clears the floor; an unknown one
          // with no live probe positive needs 72h. A throwing hook, a missing
          // evidence array, or any other verdict reads as not abandoned.
          const ref = last !== null ? last : runIdMs(dir);
          const silentMs = ref === null ? null : now - ref;
          if (readable && silentMs !== null && silentMs > STALE_INTERRUPTED_TTL_MS) {
            // #3977: archiveMerged's loop computed the verdict once already;
            // reuse it rather than spawning the same probes a second time.
            let result = ctx.runLivenessResult || null;
            if (!result) {
              try { result = runVerdict(dir, now); } catch { /* a throwing hook reads as not abandoned */ }
            }
            const evidence = result && Array.isArray(result.evidence) ? result.evidence : null;
            const verdict = result ? result.verdict : undefined;
            const dead = !!evidence && verdict === 'dead' && !evidence.some((e) => e && e.result === 'error');
            const fallback = !!evidence && verdict === 'unknown' && silentMs > LEGACY_DEAD_MS
              && !evidence.some((e) => e && LIVE_PROBES.includes(e.probe) && e.result === 'positive');
            if (dead || fallback) {
              return { kind: 'abandoned-interrupted', ttlMs: dead ? STALE_INTERRUPTED_TTL_MS : LEGACY_DEAD_MS, evidence: { lastOwnMs: last, verdict } };
            }
          }
        }
      }
    } else if (kind === 'adhoc-superseded') {
      if (dir && isAdHocStandaloneMint(dir) && state && typeof state.worktree === 'string' && state.worktree) {
        const stillLive = (worktrees || []).some((w) => path.resolve(w.path) === path.resolve(state.worktree));
        if (!stillLive && isStaleDir(dir, ADHOC_SUPERSEDED_TTL_MS, now)) {
          return { kind: 'adhoc-superseded', ttlMs: ADHOC_SUPERSEDED_TTL_MS, evidence: {} };
        }
      }
    } else if (kind === 'adhoc-session-ended') {
      // Cheap, I/O-light gates first; liveness spawns processes, so it runs
      // last. Only an exact 'dead' counts — 'live', 'unknown' and a throwing
      // liveness function all leave the dir alone. The caller's own session is
      // never swept (mirrors abandoned-interrupted's `ownLive`): it is live by
      // definition, whatever the liveness probe reads.
      const ownState = state || (sessionId && dir ? readRunState(dir) : null);
      const ownerId = ownState && typeof ownState.sessionId === 'string' ? ownState.sessionId : '';
      const ownSession = !!sessionId && ownerId === sessionId;
      if (!ownSession && dir && isMainCheckoutAdHoc(dir) && isStaleDir(dir, ADHOC_SESSION_ENDED_GRACE_MS, now)) {
        let verdict;
        try {
          verdict = liveness(dir);
        } catch {
          verdict = 'unknown';
        }
        if (verdict === 'dead') {
          return { kind: 'adhoc-session-ended', ttlMs: ADHOC_SESSION_ENDED_GRACE_MS, evidence: { verdict: 'dead' } };
        }
      }
    } else if (kind === 'structurally-stuck') {
      if (skipReason && STRUCTURALLY_STUCK_REASONS.has(skipReason) && !isAdHocIntrinsicSkip(dir, skipReason)
          && isStaleDir(dir, STRUCTURALLY_STUCK_TTL_MS, now)) {
        return { kind: 'structurally-stuck', ttlMs: STRUCTURALLY_STUCK_TTL_MS, evidence: {} };
      }
    }
  }
  return { kind: 'none', ttlMs: null, evidence: {} };
}

// #1613: visibility only — never changes what archiveMerged does with the
// directory (still just skip; the existing archive-twin "leave it in place"
// test keeps passing unmodified). Reuses the same consecutive-count +
// escalate-once machinery move-failed already uses (cache.js's trackResidue),
// under its own 'structurally-stuck' key so the two failure classes never
// blur together. A no-op below the staleness gate above — most skips, on
// most passes, are perfectly healthy in-flight runs and never reach here.
// `cacheTarget` is either a plain root string (single-call behavior,
// unchanged) or a `beginCacheBatch` handle (#1235 — batched across
// `archiveMerged`'s item loops); see cache.js's own comment on the two
// shapes.
function trackStuckSkip(cacheTarget, residueRepo, dir, reason, { escalate = escalateResidue, resolve = resolveResidue, runner, dryRun = false } = {}) {
  if (isAdHocIntrinsicSkip(dir, reason)) {
    // #2724: clearing resolves a real GitHub record, so it sits behind the same dry-run guard as pruneResidueFailures.
    // #4180: a dry run returns the plan it skipped instead of nothing.
    if (dryRun) return planClear(cacheTarget, 'structurally-stuck', dir);
    clearResidue(cacheTarget, residueRepo, 'structurally-stuck', dir, { resolve, runner, why: ADHOC_EXEMPT_WHY });
    return;
  }
  if (!isStructurallyStuck(dir, reason)) return;
  return trackResidue(cacheTarget, residueRepo, 'structurally-stuck', dir, { failed: true, lastError: `stuck at ${reason}` }, { escalate, runner, dryRun });
}

// #644 Deliverable 2 — every archive attempt's outcome, whichever of the two
// archival paths (mint vs. full run dir) produced it, flows through this one
// choke point so the consecutive-failure counter and escalation live in
// exactly one place rather than duplicated per call site. `dir` is the run
// directory — the same granularity `iterRunDirsWithState` iterates and the
// same unit a retry re-examines whole, matching the issue's own observed
// symptom ("15 run dirs stuck at move-failed"). Only `move-failed` tracks:
// the other reasons (`mkdir-failed`, `git-mv-failed`, `commit-failed`,
// `ls-files-failed`, `readdir-failed`, `tracked-entry`, `close-failed`) are
// distinct failure classes the issue never named, and folding them into the
// same counter would blur reasons that need different diagnosis.
// `escalate` and `resolve` are injectable (default to the real
// `escalateResidue` / `resolveResidue`, which shell to `gh`) so a test can
// assert escalation and resolution fired — and how many times — without
// touching real `gh` or the network.
// `cacheTarget` — plain root string, or a `beginCacheBatch` handle (#1235) —
// see `trackStuckSkip`'s own comment above.
// #4180: `dryRun` is defensive — no current dry-run caller reaches here (finishArchiveAttempt and
// archiveMergedRun return first). It forwards to trackResidue, turns the success-branch writes into
// no-ops, and returns the plan.
function trackArchiveResult(cacheTarget, residueRepo, dir, result, { escalate = escalateResidue, resolve = resolveResidue, runner, dryRun = false } = {}) {
  if (result.ok) {
    // The real success path below clears `structurally-stuck` (resolving an escalated record), so a
    // dry run returns that clear as its plan.
    if (dryRun) return planClear(cacheTarget, 'structurally-stuck', dir);
    recordResidueSuccess(cacheTarget, 'move-failed', dir);
    // #1613: a dir that just successfully archived can no longer be
    // structurally stuck — clear any prior tracking so a future, unrelated
    // reuse of this path (unlikely — paths are timestamp-uniqued, but cheap
    // to guard) starts a fresh count rather than resuming a stale one.
    // #4202: an escalated entry resolves off the consolidated record rather
    // than being silently dropped; a failed resolve keeps it for the next pass.
    clearResidue(cacheTarget, residueRepo, 'structurally-stuck', dir, { resolve, runner });
    return;
  }
  // Archive-specific vocabulary — not part of the shared branching cache.js's
  // trackResidue dedups (#1233) — so it stays here, ahead of the shared
  // call, rather than moving inside it.
  // #2330: a genuinely diverged work twin (`work-twin-conflict` and its
  // resolve-failed variants) is exactly as structurally stuck as
  // `move-failed` — route it into the same residue-escalation streak instead
  // of dropping it silently on every pass. Each reason keeps its own bucket
  // (passed through as `result.reason` rather than folded into the literal
  // `'move-failed'` string) so a filed escalation issue names the actual
  // failure — a `work-twin-resolve-failed-partial-revert` is a worse state
  // than a clean `work-twin-conflict` and a human resolving the escalation
  // needs to tell them apart.
  if (result.reason !== 'move-failed'
    && result.reason !== 'work-twin-conflict'
    && result.reason !== 'work-twin-resolve-failed'
    && result.reason !== 'work-twin-resolve-failed-partial-revert') return;
  // Mirrors reap-merged.js's trackReapResidue: forward the underlying error
  // (now captured at each move-failed catch site above) into the shared
  // residue-tracking/escalation choke point.
  return trackResidue(cacheTarget, residueRepo, result.reason, dir, { failed: true, lastError: result.lastError }, { escalate, runner, dryRun });
}

// #1544: `iterRunDirsWithState` (context.js) excludes every `status:
// 'clean'` dir by design (line ~143 of that file) — most of its callers
// treat a clean run as "nothing left to do here," which is right for
// resolveRun/session-start but wrong for this sweep specifically. A run dir
// close-run already marked `{status: 'clean', worktree: null}` is normally
// archived within the same wrap-up pass (archive-run runs immediately
// after) — but a headless second call that completed close-run and then
// exited (or crashed) before archive-run leaves that dir sitting in
// `pipelines/` forever, invisible to the loop below. Scan the same
// top-level pipelines/ listing directly, filtered to `status: 'clean'` —
// gated below on a confirmed merged PR (never bare clean-status alone, per
// this issue's own gotcha: a clean status is not itself proof the PR
// merged).
// #1738: reduced to the shared iterator's own `{ status: 'clean' }` filter —
// same anchor, ordering, archive-twin skip, and `archiving`-claim skip every
// other iterRunDirsWithState caller already gets, rather than this file's own
// third hand-rolled copy of the walk.
// #3503: this sweep is exempt from the merged-partial record check — wrap-up
// already closed a `clean` run, so no record is still being built. #3668: this
// loop tracks only console-never-rendered-staged-pending skips of auto-merge
// runs (the short-circuit, or since #3740 the dispatch bundle gate), plus (#3945)
// the two tiebreak reasons, which a closed run can never converge on its own, and
// (#4171) cant-tell-unfiled (see the clean loop's onSkip). close-run has already run,
// so no later step renders a console or applies those staged items, and
// archive-run refuses exactly that subset — an untracked skip would freeze the
// dir silently. Other closed no-console staged-pending runs stay untracked:
// they are typically in-terminal consoles that retain staged/ by design. The
// other skip reasons stay untracked too: their states (no-pr, pr-open, …) have
// their own resolution paths or are pre-existing behavior the #1733 test pins.
function iterCleanRunDirs(root) {
  return [...iterRunDirsWithState(root, { status: 'clean' })];
}

// Shared dryRun/track/push tail for archiveMerged's main-loop branches below
// (isArchivedPendingTrackedMove, isClosedSlugStuck, orphaned-mint,
// adhoc-superseded, the by-number fallback) — each reaches this exact
// dryRun-short-circuit-else-archive-and-track sequence once its own branch-
// specific `produceResult` is ready to run. Pulled out only because the tail
// itself was five byte-identical copies; every branch keeps its own
// condition, comment, and `continue` at the call site.
function finishArchiveAttempt(cacheTarget, residueRepo, dir, dryRun, runner, archived, skipped, produceResult) {
  if (dryRun) { archived.push(dir); return; }
  const result = produceResult();
  trackArchiveResult(cacheTarget, residueRepo, dir, result, { runner });
  if (!result.ok) { skipped.push({ runDir: dir, reason: result.reason }); return; }
  archived.push(dir);
}

// #3503: the caller-side half of the merged-partial gate, shared by the
// branch-joined path (archiveMergedRun) and the by-number fallback
// (byNumberRecordSkip) so neither re-derives it. `decideArchiveCore` stays pure;
// everything that needs I/O lives here. Any decision but a merged-partial skip
// passes through untouched. Otherwise, from the gate's `unclosed` set U:
//   1. empty linkage: a merged PR whose `closingIssuesReferences` is `[]` (not
//      absent) says nothing — GitHub links no closing keyword into a non-default
//      base branch — so only a record the run's manifest still lists pending or
//      running stays in U; every other record counts as satisfied.
//   2. the issue itself: a record whose GitHub issue is CLOSED (a second PR,
//      closed by hand, closed at /release) is satisfied. A probe failure or a
//      non-object answer keeps the record in U — fails closed.
// An empty U' archives exactly as the fully-closed path does; otherwise the skip
// stays merged-partial with U'.
// #3945: a merged-partial skip never reached decideArchiveCore's coverage
// check, so when settling turns it into an archive, `coverage` is checked here.
function settleMergedPartial(root, dir, prState, decision, coverage) {
  if (decision.action !== 'skip' || decision.reason !== 'merged-partial') return decision;
  let unclosed = decision.unclosed;
  if (Array.isArray(prState.closingIssuesReferences) && prState.closingIssuesReferences.length === 0) {
    const inFlight = new Set(inFlightRecords(dir));
    unclosed = unclosed.filter((n) => inFlight.has(n));
  }
  unclosed = unclosed.filter((n) => {
    const issue = resolveIssueStateByNumber(root, n);
    return !(issue && typeof issue === 'object' && issue.state === 'CLOSED');
  });
  return unclosed.length > 0 ? { ...decision, unclosed } : archiveUnlessTiebreakGap(coverage);
}

// #3503: `unclosed` rides along on a merged-partial skip only; #3945: `missing`
// and `hint` ride along on a tiebreak skip only; #4172: `hint` also rides along
// on a console-residue skip; #4171: `unfiled` rides along on a cant-tell-unfiled
// skip (with its `hint`). Every other reason keeps the bare {runDir, reason}
// shape.
function skippedEntry(dir, { reason, unclosed, missing, unfiled, hint }) {
  const entry = { runDir: dir, reason };
  if (unclosed !== undefined) entry.unclosed = unclosed;
  if (missing !== undefined) entry.missing = missing;
  if (unfiled !== undefined) entry.unfiled = unfiled;
  if (hint !== undefined) entry.hint = hint;
  return entry;
}

// #3503: the by-number fallback's record guard, for the MERGED branches that
// would archive. Reuses decideArchiveCore's own rule (hasStagedPending is false
// on both call sites, which are reached only once staged/ is clear or the
// console is resolved), settled by settleMergedPartial. Returns the skip
// decision, or null to proceed.
function byNumberRecordSkip(root, dir, byNumber, consoleState, records, repoSlug, repoRefusal) {
  const coverage = runTiebreakCoverage(dir);
  const decision = settleMergedPartial(
    root, dir, byNumber, decideArchiveCore(byNumber, consoleState, false, { records, repoSlug, repoRefusal }, coverage), coverage,
  );
  return decision.action === 'skip' ? decision : null;
}

// #3416: a run's PR identity is its stamped run-state.json `pr.number`, not
// its branch name — a worktree branch name is reused across runs, so
// `gh pr list --head {branch}` can return a MERGED PR from an earlier run that
// shared the name and archive a live run. The by-branch lookup is the fallback
// only when no number is stamped (or the by-number probe returns null). Any
// failure string from the by-number probe (`'gh-absent'`, `'network-failure'`,
// `'invalid-arguments'`, `'pr-not-found'`) is returned as-is, never falling
// back to the branch: the branch lookup would reintroduce the same
// misattribution on a transient gh failure.
// #4032: `prStates`, when given, is the pass-shared PR-state resolver
// (pr-state-cache.js) answering both lookups; absent, the direct pr-state.js
// calls this function has always made.
function resolveRunPrState(root, state, branch, prStates) {
  if (state && state.pr && state.pr.number) {
    const byNumber = prStates ? prStates.byNumber(state.pr.number) : resolvePrStateByNumber(root, state.pr.number);
    if (byNumber !== null) return byNumber;
  }
  return prStates ? prStates.byBranch(branch) : resolvePrState(root, branch);
}

// #1733: the merged-PR archive sequence both the main loop and the
// #1544 clean-status sweep run. The run's PR is resolved via resolveRunPrState
// (#3416: stamped `pr.number` first, `branch` second) -> decideArchiveCore ->
// (skip, with the caller's own onSkip hook) -> localHasMerge ->
// (skip on not-yet-caught-up) -> dryRun short-circuit -> archiveRunDir ->
// trackArchiveResult. `onSkip` is the one place the two callers genuinely
// differ: the main loop calls `trackStuckSkip` on every `decideArchiveCore`
// skip (#1613's structurally-stuck visibility); the clean loop passes a hook
// that tracks only console-never-rendered-staged-pending on auto-merge
// runs (#3668, #3740), the two tiebreak reasons (#3945) and cant-tell-unfiled (#4171) — see
// iterCleanRunDirs' comment for why that subset, and why the rest stay untracked.
function archiveMergedRun({
  root, residueRepo, dir, branch, state, dryRun, onSkip, runner, cacheTarget = root, integration, recordCheck, prStates, archive,
}) {
  const prState = resolveRunPrState(root, state, branch, prStates);
  const consoleState = readConsoleState(dir);
  // #3249: the staged-items exception (hasStagedPending) fires on this, the
  // ordinary production path pr-first-merge-post-merge.md Step 4.2's reconcile
  // hits, because hasStagedItems(dir) is passed to decideArchiveCore directly.
  // #3503: `recordCheck`'s `records` (the run's required records) is omitted by the clean
  // sweep on purpose — see iterCleanRunDirs; it passes only `repoRefusal` (#4794).
  const coverage = runTiebreakCoverage(dir);
  const decision = settleMergedPartial(
    root, dir, prState, decideArchiveCore(prState, consoleState, hasStagedItems(dir), recordCheck, coverage), coverage,
  );
  if (decision.action === 'skip') {
    if (onSkip) onSkip(decision.reason);
    const hint = decision.reason === 'console-residue' ? consoleResidueHint(dir) : decision.hint;
    return {
      outcome: 'skipped', reason: decision.reason, unclosed: decision.unclosed, missing: decision.missing, unfiled: decision.unfiled, hint,
    };
  }

  const hasMerge = localHasMerge(root, prState.mergeCommit, integration, { dryRun });
  if (hasMerge !== true) {
    return { outcome: 'skipped', reason: hasMerge === false ? 'local-behind-merge' : 'merge-commit-unknown' };
  }
  if (dryRun) return { outcome: 'archived' };

  const result = archive(root, dir);
  trackArchiveResult(cacheTarget, residueRepo, dir, result, { runner });
  if (!result.ok) return { outcome: 'skipped', reason: result.reason };
  return { outcome: 'archived' };
}

// The parsed `git worktree list --porcelain` for `root`; [] when git cannot
// answer (archiveMerged and prefetchArchivePrStates both read it once per pass).
// #4032: `cache` (run-integrity.js's opt-in `{ worktreeList, integrationBranch }`
// shape, optional) makes that read the same one every per-dir `checkRunIntegrity`
// shares; absent, it spawns fresh exactly as before.
function listWorktreesOrEmpty(root, cache) {
  return parseWorktreeList(worktreeListStdout(root, cache));
}

// The branch a main-loop run dir is joined to: its stamped worktree's live
// branch first, then run-integrity.js's `fallbackBranch`. archiveMerged's main
// loop and prefetchArchivePrStates both derive it here so a prefetch can never
// warm a different branch than the loop later looks up.
function runDirBranch(root, dir, state, worktrees) {
  const stampedWorktree = (state && state.worktree) || null;
  const wtEntry = stampedWorktree
    ? worktrees.find((w) => path.resolve(w.path) === path.resolve(stampedWorktree))
    : null;
  return (wtEntry && wtEntry.branch) || fallbackBranch(root, dir, state);
}

// #4032: warm the pass's PR-state resolver for every run dir archiveMerged
// will probe, concurrently, so the sequential loop below hits the memo. Two
// phases mirror the loop's own lookup order: stamped `pr.number`s first, then
// the branch of every dir whose number is absent or came back `null` (the only
// case resolveRunPrState falls through to the branch lookup). Includes the
// `status: 'clean'` sweep dirs, whose branch is `fallbackBranch` directly.
async function prefetchArchivePrStates(root, prStates, { cache } = {}) {
  const worktrees = listWorktreesOrEmpty(root, cache);
  const entries = [];
  for (const { dir, state } of iterRunDirsWithState(root)) {
    entries.push({ state, branch: runDirBranch(root, dir, state, worktrees) });
  }
  for (const { dir, state } of iterCleanRunDirs(root)) {
    entries.push({ state, branch: fallbackBranch(root, dir, state) });
  }
  const numberOf = (state) => (state && state.pr && state.pr.number) || null;
  const numbers = entries.map((e) => numberOf(e.state)).filter(Boolean);
  await prStates.prefetch({ numbers });
  const branches = [];
  for (const { state, branch } of entries) {
    if (!branch) continue;
    const n = numberOf(state);
    // Peek, never a live call: only a number phase 1 answered `null` falls
    // through to its branch. A number with no known answer (a phase-1 failure,
    // never memoized) queues nothing — the loop's resolveRunPrState returns the
    // failure for it and never queries the branch.
    if (n && prStates.peekNumber(n) !== null) continue;
    branches.push(branch);
  }
  await prStates.prefetch({ branches });
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

// #4421: how many run dirs under the main checkout's pipelines/ have no owner block for
// run-liveness to ask — an owner-less non-clean run state (a missing `status` counts), or no
// run-state.json at all (runLiveness's legacy route serves an absent file too, spec). An
// unparseable or non-object file is neither: it is a file the module cannot read, not a run
// that never had an owner; neither is a run-state.json whose type cannot be read (lstatType
// `unreadable`). Rides iterRunDirsWithState, so it keeps that iterator's run-id,
// archive-twin and `archiving`-claim filters and never counts archive/. 0 when pipelines/ does
// not exist; null when it cannot be read (the caller then leaves the field out).
function countOwnerlessNonClean(root) {
  try {
    fs.readdirSync(path.join(root, '.claude-tweaks', 'pipelines'));
  } catch (e) {
    return e && e.code === 'ENOENT' ? 0 : null;
  }
  let count = 0;
  for (const { dir, state } of iterRunDirsWithState(root)) {
    if (state === null) {
      if (lstatType(path.join(dir, 'run-state.json')).type === 'missing') count++;
    } else if (isPlainObject(state) && !isPlainObject(state.owner) && state.status !== 'clean') {
      // (`status !== 'clean'` is defensive: the iterator already drops `clean` dirs, so nothing relies on it.)
      count++;
    }
  }
  return count;
}

// #3977: the run-liveness verdict archiveMerged's loop-top guard reads. A run
// dir with no run-state.json is `unknown` without asking (runLiveness's legacy
// route would otherwise read a state-less dir `dead`); a throwing hook, or a
// result with no evidence array, is `unknown` too. Those stand-ins are marked
// `asked: false` so classifyRunDir never treats them as a real verdict (its
// abandoned-interrupted kind reads a throwing hook as "not abandoned").
function verdictAtGuard(dir, state, runVerdict, now) {
  const notAsked = { verdict: 'unknown', evidence: [], asked: false };
  if (state === null || state === undefined) return notAsked;
  let result = null;
  try { result = (runVerdict || defaultRunVerdict)(dir, now); } catch { /* unknown below */ }
  if (!result || !Array.isArray(result.evidence) || typeof result.verdict !== 'string') return notAsked;
  return result;
}

// #3977: the run-disposition table (run-liveness/disposition.js) runs in
// REPORT-ONLY mode in this release: reconcile says which runs it would close and
// which are orphans needing a human, and closes nothing. A release step, not a
// policy key — so every consumer project gets a dry run on its own pile first.
// Read at exactly one site (archiveMerged's return; a source-scan test pins it).
const RUN_AUTO_CLOSE_REPORT_ONLY = true;

// #3977: evaluate the disposition for every non-clean run dir still present
// (dirs this pass archived — `exclude` — are skipped, so a dry run never
// reports a run twice). Writes nothing anywhere. `verdicts` is archiveMerged's
// per-pass map; a dir missing from it is asked the guard's way. A run with
// neither a stamped pr.number nor a branch has no PR lookup to make, so its PR
// fact is `unknown`, never `none`.
// -> { reportOnly: true, wouldClose: [{ runId, runDir, reason, evidence, dropFindings }],
//      orphaned: [{ runId, runDir, reason, pr }], unknown: number } — both lists newest run id first.
function reportRunDispositions({
  root, worktrees = [], verdicts = new Map(), exclude = new Set(), prStates, integration, now = Date.now(), runVerdict, deps = {},
} = {}) {
  const report = { reportOnly: true, wouldClose: [], orphaned: [], unknown: 0 };
  try {
    for (const { dir, state } of iterRunDirsWithState(root)) {
      if (exclude.has(dir)) continue;
      const liveResult = verdicts.get(dir) || verdictAtGuard(dir, state, runVerdict, now);
      const verdict = liveResult.verdict;
      if (verdict === 'unknown') report.unknown += 1;
      if (verdict !== 'dead') continue;
      // The recorded name counts even when the branch itself is gone: "the
      // branch no longer exists anywhere" is exactly what row 12 asks.
      const recorded = (state && state.pr && typeof state.pr.branch === 'string' && state.pr.branch) || branchFromDecisions(dir);
      const branch = runDirBranch(root, dir, state, worktrees) || recorded || null;
      const hasPrIdentity = !!(state && state.pr && state.pr.number) || !!branch;
      let prState;
      if (hasPrIdentity) {
        try { prState = (deps.resolvePr || resolveRunPrState)(root, state, branch, prStates); } catch { prState = undefined; }
      }
      const facts = gatherFacts({
        root, dir, state, branch, integration, prState, now, deps: { listStaged: listStagedItems, ...(deps.git ? { git: deps.git } : {}) },
      });
      const d = disposition({ ...facts, verdict });
      const runId = path.basename(dir);
      if (d.action === 'close') {
        report.wouldClose.push({ runId, runDir: dir, reason: d.reason, evidence: d.evidence, dropFindings: d.dropFindings });
      } else if (d.action === 'orphan') {
        report.orphaned.push({ runId, runDir: dir, reason: d.reason, pr: d.evidence.prNumber });
      }
    }
  } catch (err) {
    return { reportOnly: true, wouldClose: [], orphaned: [], unknown: 0, error: (err && err.message) || String(err) };
  }
  const newestFirst = (a, b) => (a.runId < b.runId ? 1 : a.runId > b.runId ? -1 : 0);
  report.wouldClose.sort(newestFirst);
  report.orphaned.sort(newestFirst);
  return report;
}

// #4599: `postMergeDeferred` lists the run dirs the same pass's post-merge check skipped for a
// RETRYABLE reason (post-merge.js's `deferred`). Archived runs are never walked again, so archiving
// one would turn "a later pass" into never. Each listed dir is skipped `post-merge-pending` in both
// loops, ahead of every other per-run step, and is deliberately NOT fed to the stuck-skip tracker:
// the skip is transient and must never escalate as residue. Paths are compared resolved.
function archiveMerged({
  cwd, dryRun = false, sessionId = process.env.CLAUDE_CODE_SESSION_ID || null, runner, integration, prStates, cache, liveness, runVerdict,
  postMergeDeferred = [], gateDeps,
} = {}) {
  const archived = [];
  const skipped = [];
  // #3721: the commit an archive attempt made, keyed by run dir — recorded whether the attempt then archived or refused.
  const archiveCommits = {};
  function archive(archiveRoot, runDir) {
    const result = archiveRunDir(archiveRoot, runDir);
    if (result.commit) archiveCommits[runDir] = result.commit;
    return result;
  }
  const postMergePending = new Set((Array.isArray(postMergeDeferred) ? postMergeDeferred : []).map((d) => path.resolve(d)));
  const start = cwd || process.cwd();
  const root = mainCheckoutRoot(start);
  if (!root) return { archived, skipped, archiveCommits, residuePlan: dryRun ? [] : null, residueErrors: [] };
  // #4794: one gated read of origin. The record check compares the bare slug against the PR's
  // host-less closingIssuesReferences; residue escalation takes the --repo value for the one host
  // (bare on gh's default host), or `{ refusal }` for a refused origin, which files nothing.
  const target = repoTargetOf(root, gateDeps);
  const repoRefusal = target && target.refusal ? target.refusal : null;
  const repoSlug = target && !repoRefusal ? target.slug : null;
  const residueRepo = residueRepoOf(target);
  // #3503: `work-backend: local-files` records are not GitHub issues, so a PR's
  // closingIssuesReferences can never attest them: the record check stays off,
  // and so does isClosedSlugStuck's issue-state probe (#4191). Read once per
  // pass; an absent file or line (unconfigured) keeps the check (pr-first is
  // GitHub-backed by construction).
  const recordCheckApplies = readWorkBackend(root) !== 'local-files';

  // #4032: `cache`, when given, is the pass-shared run-integrity cache — the
  // loop's own list and every per-dir checkRunIntegrity below read it through
  // one entry. Safe because nothing in this function changes the worktree set
  // (archiveRunDir moves run dirs only); reap, which does, runs after archive.
  const worktrees = listWorktreesOrEmpty(root, cache);

  // #1235: one read before both loops below, one write after — instead of
  // one read-modify-write per archived/skipped/stuck item. See cache.js's
  // `beginCacheBatch` for the atomicity tradeoff this accepts.
  const cacheBatch = beginCacheBatch(root);

  // #4180: on a dry run every stuck-skip tracking call returns the plan it would have executed;
  // collect the non-`none` ones for the caller. `null` on a real run (nothing was planned).
  const residuePlan = dryRun ? [] : null;
  const track = (dir, reason) => {
    const plan = trackStuckSkip(cacheBatch, residueRepo, dir, reason, { runner, dryRun });
    if (plan && plan.action !== 'none') residuePlan.push(plan);
  };

  // #3977: one liveness verdict per run per pass, shared by the loop-top guard,
  // classifyRunDir's abandoned-interrupted kind and the disposition report.
  const passNow = Date.now();
  const verdicts = new Map();

  // #3975: without worktree-always, at most one clean-twin shell is archived in place per pass.
  let shellSlotUsed = false;
  for (const { dir, state } of iterRunDirsWithState(root, { includeTrackedShells: true })) {
    // #4599: first, before any per-run work — see the header comment above archiveMerged.
    if (postMergePending.has(path.resolve(dir))) {
      skipped.push({ runDir: dir, reason: 'post-merge-pending' });
      continue;
    }

    // #3977: no archive path acts on a run whose session is provably live —
    // closing it would end that run's enforcement and event logging under a
    // sibling session still driving it. `unknown` and `dead` fall through to
    // the paths below unchanged (each has its own evidence).
    const liveResult = verdictAtGuard(dir, state, runVerdict, passNow);
    verdicts.set(dir, liveResult);
    if (liveResult.verdict === 'live') {
      skipped.push({ runDir: dir, reason: 'live' });
      continue;
    }

    // #1892 Deliverable 2: the split state — archive twin already exists,
    // live path holds only tracked `work/` headers — sits ahead of every
    // other branch below, regardless of age: the orphaned-mint action's own
    // hasTrackedContent routing would eventually reach archiveRunDir's now-
    // idempotent twin-comparison fix (Deliverable 1) too, but only once the
    // dir is old enough AND config.yml is absent, and only by accident of
    // that unrelated gate. Checked unconditionally here instead. Under
    // `worktree-always: true`, this project's convention is that a git-
    // tracked commit against the main checkout goes out via a worktree/PR,
    // not straight from this in-process sweep — surface a distinct,
    // actionable skip with the completing command rather than committing
    // here; the reason is never tracked toward `move-failed` escalation
    // (Deliverable 2's own AC). Without `worktree-always`, archive it
    // directly via archiveRunDir, same as any other archival.
    if (isArchivedPendingTrackedMove(root, dir)) {
      const twinArchiveDir = path.join(root, '.claude-tweaks', 'pipelines', 'archive', path.basename(dir));
      const twinState = readRunState(twinArchiveDir);
      if (twinState && twinState.status === 'clean') {
        // #3975: a clean-twin shell. The CLI is its completion; in place, only one per pass,
        // and never one whose work/ differs from the twin's (archiveRunDir would refuse it).
        const skipShell = () => skipped.push({
          runDir: dir, reason: 'archived-pending-tracked-move', command: archivedPendingTrackedMoveCommand(root), shell: true,
        });
        if (isWorktreeAlwaysOn(root) || shellSlotUsed || shellWorkTwinDiffers(root, dir)) { skipShell(); continue; }
        shellSlotUsed = true;
        finishArchiveAttempt(cacheBatch, residueRepo, dir, dryRun, runner, archived, skipped, () => {
          const result = archive(root, dir);
          if (!result.ok) {
            // archiveRunDir merged `archiving` into the clean twin's run-state; a refusal after that
            // marker leaves it, which would hide the twin's clean status from the next pass. Best-effort.
            try { writeRunState(twinArchiveDir, { status: 'clean' }); } catch { /* best-effort */ }
          }
          return result;
        });
        continue;
      }
      if (isWorktreeAlwaysOn(root)) {
        skipped.push({
          runDir: dir,
          reason: 'archived-pending-tracked-move',
          command: archiveRunCommand(dir),
        });
        continue;
      }
      finishArchiveAttempt(cacheBatch, residueRepo, dir, dryRun, runner, archived, skipped, () => archive(root, dir));
      continue;
    }

    // #1811 Deliverable 3: a config.yml-only dir with no run-state.json at
    // all (the 1378-816 shape) has no branch, no PR, and nothing the
    // classifier below or the by-number probe further down can resolve — it
    // otherwise escalates at structurally-stuck forever. Terminal once every
    // record named in its own slug is independently CLOSED. Checked ahead of
    // the classifier (which requires a `state` object to say anything at all
    // about abandoned-interrupted/adhoc-superseded, and would answer
    // 'orphaned-mint' — wrongly — for this shape, since config.yml IS
    // present here) and never tracked toward move-failed/structurally-stuck
    // escalation on success (trackArchiveResult's own success branch clears
    // both). Off under `work-backend: local-files` (recordCheckApplies): a
    // local-files record number is not a GitHub issue, so an unrelated CLOSED
    // issue of the same number must not archive the dir (#4191).
    if (recordCheckApplies && isClosedSlugStuck(root, dir, state)) {
      finishArchiveAttempt(cacheBatch, residueRepo, dir, dryRun, runner, archived, skipped, () => archive(root, dir));
      continue;
    }

    // iterRunDirsWithState already excludes status: 'clean' — every dir
    // reached here is genuinely non-terminal.
    //
    // #1732: one classification call covering the four TTL-based lifecycle
    // kinds (orphaned-mint, abandoned-interrupted, adhoc-superseded, and —
    // #4179 — adhoc-session-ended; the first three this loop used to check as
    // separate, interleaved early-return branches), then
    // one dispatch per kind below — a per-kind action table, not a
    // detector-specific chain. Precedence is classifyRunDir's own
    // first-match order, unchanged from what this loop checked before
    // consolidation.
    const classification = classifyRunDir({
      dir, state, worktrees, sessionId, liveness, runVerdict, runLivenessResult: liveResult.asked === false ? null : liveResult,
      kinds: ['orphaned-mint', 'abandoned-interrupted', 'adhoc-superseded', 'adhoc-session-ended'],
    });
    let { kind } = classification;
    // #1673/#1732: the `checkRunIntegrity` shipped-unclosed evidence gate is
    // call-site-only (classifyRunDir's own comment explains why it can't be
    // folded into the kind itself). A dir that classifies
    // 'abandoned-interrupted' but fails this companion check is NOT actually
    // that kind — it falls through to the next-lower-precedence kind
    // (adhoc-superseded) exactly as the pre-consolidation `&&`-chained
    // early-return did, via one small follow-up classify call scoped to just
    // the two remaining kinds (adhoc-superseded, adhoc-session-ended).
    // #4387: the verdict is kept — its evidence.branch is the branch the shipped proof used.
    const integrity = kind === 'abandoned-interrupted' ? checkRunIntegrity(dir, { cache }) : null;
    if (integrity && integrity.state !== 'shipped-unclosed') {
      kind = classifyRunDir({ dir, state, worktrees, sessionId, liveness, kinds: ['adhoc-superseded', 'adhoc-session-ended'] }).kind;
    }

    if (kind === 'orphaned-mint') {
      // #2227: tracked content (a materialized work/ spec) needs archiveRunDir's
      // git mv + commit — same (root, dir) signature and {ok, reason} contract,
      // so the result handling below is shared. A bare mint with nothing
      // tracked keeps the fs-only move; see hasTrackedContent above.
      finishArchiveAttempt(cacheBatch, residueRepo, dir, dryRun, runner, archived, skipped, () => (
        hasTrackedContent(root, dir) ? archive(root, dir) : archiveOrphanedMint(root, dir)
      ));
      continue;
    }

    // #1673: an abandoned `interrupted` run whose work actually shipped. This
    // has to sit ahead of the no-worktree/no-branch skips below: those are
    // exactly where such a run dies today, because its worktree was torn down
    // long ago and there is no live entry to derive a branch from. #1672's
    // fallback evidence is what lets checkRunIntegrity answer at all here.
    if (kind === 'abandoned-interrupted') {
      if (dryRun) { archived.push(dir); continue; }
      // #4387: the shipped evidence above may be origin-side; archive only once the
      // checkout the `git mv` runs against holds the run's branch too.
      if (runBehindLocalIntegration(root, integrity.evidence.branch, integration)) {
        skipped.push({ runDir: dir, reason: 'local-behind-merge' });
        continue;
      }
      // Moves-first, close-last — the same invariant this file's own header
      // comment above archiveRunDir (line ~185, "Moves-first, close-last
      // ordering") states for the pre-existing archive path: marking a run
      // terminal BEFORE its move succeeds would make a failed move
      // permanently invisible, since iterRunDirsWithState skips any run
      // already status: 'clean'. Archive FIRST — a failure here leaves the
      // run non-terminal (still 'interrupted') and retryable next pass, which
      // is the whole point — and only close it once the move has actually
      // landed.
      const archiveResult = archive(root, dir);
      trackArchiveResult(cacheBatch, residueRepo, dir, archiveResult, { runner });
      if (!archiveResult.ok) {
        // Non-'move-failed' reasons (mkdir-failed, git-mv-failed,
        // commit-failed, ls-files-failed, tracked-entry, readdir-failed) are
        // retried next pass — the run stays non-terminal above — but
        // trackArchiveResult only feeds the residue-escalation counter on
        // 'move-failed' (pre-existing behavior shared with the merged-PR
        // archive path, unchanged here), so a failure of one of those other
        // kinds is visible in `skipped` but will not self-escalate.
        skipped.push({ runDir: dir, reason: archiveResult.reason });
        continue;
      }
      // Only now, against the ARCHIVED directory — everything (events.jsonl,
      // run-state.json, work/) has already moved there — close the run
      // terminal. closeRunState, not a hand-rolled status write — it owns the
      // close-without-wrapup event and the un-archived-work advisory, which
      // is what makes an automated close indistinguishable from a manual one
      // in the ledger.
      //
      // `explicit: true` is defensible ONLY because classifying
      // 'abandoned-interrupted' plus the shipped-unclosed evidence gate have
      // ALREADY made the ownership determination upstream, above — this call
      // site owns that decision instead of delegating it to closeRunState's
      // own foreign-owner refusal, rather than claiming ownership doesn't
      // matter here. Weakening either upstream gate would silently weaken
      // this bypass too.
      const archiveDir = path.join(root, '.claude-tweaks', 'pipelines', 'archive', path.basename(dir));
      // #1012: closeRunState now takes callerIdentity ({ sessionId, cwd })
      // instead of a bare sessionId — explicit: true still bypasses the
      // foreign-owner refusal regardless (see the comment above), so this
      // is a signature-consistency update, not a behavior change here.
      // #2553: `treatCleanAsAlreadyClosed: false` — archiveRunDir (just
      // above) already wrote `status: 'clean'` to archiveDir as its OWN
      // bookkeeping step in this same synchronous sequence, never via a
      // prior closeRunState call, so this is the first and only real
      // close-without-wrapup check for this run; closeRunState's own
      // already-clean suppression (meant for a genuinely repeated close —
      // see that function's header comment) must not fire here.
      const closeResult = closeRunState(archiveDir, {
        explicit: true, callerIdentity: { sessionId, cwd }, treatCleanAsAlreadyClosed: false,
      });
      if (!closeResult.writeOk) {
        // The move already succeeded — never roll it back over a close-write
        // failure; the run is physically archived either way. Just make the
        // failure visible instead of silently reporting a clean archive: its
        // status may not actually read 'clean'.
        skipped.push({ runDir: dir, reason: 'close-write-failed' });
        continue;
      }
      archived.push(dir);
      continue;
    }

    // #1604: a genuine ad-hoc-standalone dir whose worktree is definitively
    // gone (session over) is otherwise permanently stuck below — it never
    // gets a console.json (decideArchiveCore's console-never-rendered skip) and
    // its worktree lookup fails the moment the ordinary reap sweep tears it
    // down (no-worktree/no-branch skip). Intercept it here, ahead of both,
    // once ADHOC_SUPERSEDED_TTL_MS has passed — #1117's own invariant (never
    // sweep a still-live ad-hoc session) is unchanged: classifyRunDir never
    // returns 'adhoc-superseded' while the worktree still resolves, regardless
    // of age.
    //
    // #4179: 'adhoc-session-ended' is the same archive for the one shape
    // adhoc-superseded can never claim — a dir stamped with the main checkout,
    // which is always a registered worktree. Its end-of-session evidence is the
    // session's liveness verdict rather than a worktree's absence, but the dir
    // is the same real dev session with the same possible tracked work/ subtree,
    // so it shares archiveRunDir and the #593 tracked-entry guard below.
    if (kind === 'adhoc-superseded' || kind === 'adhoc-session-ended') {
      // archiveRunDir, not archiveOrphanedMint: an ad-hoc-standalone dir is a
      // real dev session that can have materialized a spec (a git-tracked work/
      // subtree) before being abandoned. archiveOrphanedMint is a bare
      // fs.renameSync with no tracked-entry guard — archiveRunDir's #593 guard
      // (git-mv work/ + commit, refuse on any other tracked entry) is what this
      // path needs; same (root, dir) signature and {ok, reason} contract. The
      // orphaned-mint branch above makes the same choice per-dir via
      // hasTrackedContent (#2227) — this branch is unconditional because an
      // ad-hoc dir is always a real session, tracked spec or not.
      finishArchiveAttempt(cacheBatch, residueRepo, dir, dryRun, runner, archived, skipped, () => archive(root, dir));
      continue;
    }

    // #1684: `state.worktree` can be legitimately unstamped for a run that
    // shipped fine — e.g. a `/flow` run split across two Task-call sessions,
    // where `record-worktree`'s write from the second session gets classified
    // foreign and never lands. Hard-requiring the worktree-list lookup here
    // stranded such a run at 'no-worktree' forever, even once its PR
    // confirmably merged. Mirror the clean-status sweep's own fallback below
    // (and `checkRunIntegrity`'s "live wins, fallback only when it can't
    // answer" precedent, run-integrity.js): try the live worktree lookup first,
    // then fall back to `fallbackBranch` (state.pr.branch, or a decisions.md
    // PR-early lifecycle line) before giving up. Skip-reason vocabulary is
    // unchanged — 'no-worktree' when state itself carries no worktree stamp,
    // 'no-branch' when a stamped worktree just doesn't resolve to a live
    // entry — both still gated on the fallback also failing.
    // #3503: the run's required record ids, computed once for both the
    // branch-joined path below and the by-number fallback.
    const records = recordCheckApplies ? runRecordSet(dir) : null;
    const stampedWorktree = (state && state.worktree) || null;
    const branch = runDirBranch(root, dir, state, worktrees);
    if (!branch) {
      const reason = stampedWorktree ? 'no-branch' : 'no-worktree';
      // #1962: a run dir whose branch can't be derived at all (fallbackBranch
      // above already tried and failed) has nothing to query `resolvePrState`
      // with — but run-state.json's `pr.number` (stamped once at PR-early
      // lifecycle time, never cleared) still names the PR. Probe it directly
      // by number instead of skipping 'no-branch'/'no-worktree' forever.
      // #2228: this fires whenever `state.pr.number` exists, regardless of
      // whether `stampedWorktree` was ever set — a run whose worktree was
      // never stamped in the first place (the #1684 gap) deserves the same
      // by-number probe as one whose stamped worktree just got torn down.
      // #2226: a closed-unmerged PR has nothing to wait for (no merge commit
      // to catch up on) and archives immediately once its console (if any)
      // is resolved; a MERGED PR reaches the same archive path, but only
      // once `localHasMerge` confirms the local checkout has actually caught
      // up on its merge commit — mirroring the general merged-PR path below.
      let skipReason = reason;
      if (state && state.pr && state.pr.number) {
        const byNumber = prStates ? prStates.byNumber(state.pr.number) : resolvePrStateByNumber(root, state.pr.number);
        // #3543: a stamped pr.number GitHub confirms names no PR is a stale
        // stamp, not an absent branch/worktree — report the real cause.
        if (byNumber === 'pr-not-found') skipReason = 'pr-not-found';
        // #4794: the primary read failed and the gate refuses origin — the same reason the
        // branch-joined path reports, so the refusal text reaches the skip as its hint.
        if (byNumber === 'unknown-host') skipReason = 'unknown-host';
        if (byNumber && typeof byNumber === 'object' && (byNumber.state === 'CLOSED' || byNumber.state === 'MERGED')) {
          if (byNumber.state === 'MERGED') {
            const hasMerge = localHasMerge(root, byNumber.mergeCommit, integration, { dryRun });
            if (hasMerge !== true) {
              skipped.push({ runDir: dir, reason: hasMerge === false ? 'local-behind-merge' : 'merge-commit-unknown' });
              continue;
            }
          }
          const consoleState = readConsoleState(dir);
          if (consoleState === 'unresolved' || consoleState === 'residue') {
            if (consoleState === 'residue') {
              skipped.push({ runDir: dir, reason: 'console-residue', hint: consoleResidueHint(dir) });
            } else {
              skipped.push({ runDir: dir, reason: 'console-unresolved' });
            }
            continue;
          }
          if (consoleState === 'none') {
            // #3249: a MERGED PR with nothing pending in staged/ is the
            // fast-lane auto-merge short-circuit's own normal shape — its
            // console was never written at all, not left unresolved — so
            // archive it the same way the ordinary branch-joined path now
            // does (decideArchiveCore's hasStagedPending exception above).
            // A CLOSED (never-merged) PR keeps the distinct, tracked reason
            // below unconditionally — there's no run left to converge
            // toward regardless of staged/'s contents.
            if (byNumber.state === 'MERGED' && !hasStagedItems(dir)) {
              const guard = byNumberRecordSkip(root, dir, byNumber, consoleState, records, repoSlug, repoRefusal);
              if (guard) {
                skipped.push(skippedEntry(dir, guard));
                track(dir, guard.reason);
                continue;
              }
              finishArchiveAttempt(cacheBatch, residueRepo, dir, dryRun, runner, archived, skipped, () => archive(root, dir));
              continue;
            }
            // #2231: a CLOSED (never-merged) PR's console will never
            // render — nothing drives this run's pipeline to wrap-up
            // anymore, so the plain 'console-never-rendered' reason's
            // usual "a human answers the console" resolution path
            // (STRUCTURALLY_STUCK_REASONS' own comment above) does not
            // apply here. Use a distinct, tracked reason so this
            // genuinely dead-ended state escalates like no-branch/
            // no-worktree/no-pr, instead of silently freezing the
            // escalation cache the way plain 'console-never-rendered'
            // does. #3297: the MERGED sub-case reached here holds real
            // pending staged/ items a human must still resolve, so it gets
            // its own tracked reason too.
            const consoleReason = byNumber.state === 'CLOSED' ? 'console-never-rendered-pr-closed' : 'console-never-rendered-staged-pending';
            skipped.push({ runDir: dir, reason: consoleReason });
            track(dir, consoleReason);
            continue;
          }
          if (byNumber.state === 'MERGED') {
            const guard = byNumberRecordSkip(root, dir, byNumber, consoleState, records, repoSlug, repoRefusal);
            if (guard) {
              skipped.push(skippedEntry(dir, guard));
              track(dir, guard.reason);
              continue;
            }
          }
          finishArchiveAttempt(cacheBatch, residueRepo, dir, dryRun, runner, archived, skipped, () => archive(root, dir));
          continue;
        }
      }
      skipped.push({ runDir: dir, reason: skipReason, ...(skipReason === 'unknown-host' && repoRefusal ? { hint: repoRefusal } : {}) });
      track(dir, skipReason);
      continue;
    }

    const runResult = archiveMergedRun({
      root, residueRepo, dir, branch, state, dryRun, runner, cacheTarget: cacheBatch, integration,
      recordCheck: { records, repoSlug, repoRefusal }, prStates, archive,
      onSkip: (reason) => track(dir, reason),
    });
    if (runResult.outcome === 'archived') { archived.push(dir); continue; }
    skipped.push(skippedEntry(dir, runResult));
  }

  // #1544: the clean-status sweep — see iterCleanRunDirs' own comment.
  // `state.worktree` is already null by construction (close-run's write), so
  // the ordinary worktree-list branch lookup above can't answer here; reuse
  // run-integrity.js's own torn-down-worktree fallback (state.pr.branch, or
  // decisions.md's PR-early lifecycle lines) instead. Otherwise identical to
  // the main loop: decideArchiveCore's merged-PR + resolved-console gate, then
  // the same local-fast-forward check before any move — via the same
  // archiveMergedRun helper. Its onSkip tracks only
  // console-never-rendered-staged-pending on auto-merge runs (#3668, #3740), and
  // the two tiebreak reasons (#3945) and cant-tell-unfiled (#4171): archive-run
  // refuses exactly those closed subsets (#3668), so an untracked skip would freeze the dir. Other closed
  // no-console staged-pending runs stay untracked (typically in-terminal
  // consoles that retain staged/ by design).
  for (const { dir, state } of iterCleanRunDirs(root)) {
    // #4599: a closed run is the usual armed-auto-merge shape, so the sweep honors the same guard.
    if (postMergePending.has(path.resolve(dir))) {
      skipped.push({ runDir: dir, reason: 'post-merge-pending' });
      continue;
    }
    const branch = fallbackBranch(root, dir, state);
    if (!branch) { skipped.push({ runDir: dir, reason: 'no-branch' }); continue; }

    const runResult = archiveMergedRun({
      root, residueRepo, dir, branch, state, dryRun, runner, cacheTarget: cacheBatch, integration, prStates, archive,
      // #4794: no `records` (the sweep's record check stays off), only the refusal, so an `unknown-host` skip carries its hint.
      recordCheck: { repoRefusal },
      onSkip: (reason) => {
        if (reason === 'console-never-rendered-staged-pending' && consoleReplacedByAutoMerge(dir)) track(dir, reason);
        if (reason === 'tiebreak-coverage-missing' || reason === 'tiebreak-artifact-invalid' || reason === 'cant-tell-unfiled') track(dir, reason);
      },
    });
    if (runResult.outcome === 'archived') { archived.push(dir); continue; }
    skipped.push(skippedEntry(dir, runResult));
  }

  // #1235: flush the batched residue updates from both loops above BEFORE
  // pruneResidueFailures reads the cache — that call does its own
  // independent readCache/writeCache round-trip (a single call per pass, not
  // per item, so it was never part of this record's batching scope), and
  // needs to see this pass's own updates rather than stale on-disk state.
  commitCacheBatch(cacheBatch, { dryRun });

  // #1892 Deliverable 3: prune residueFailures entries whose live path no
  // longer exists — after every archival attempt this pass made. A dir this
  // pass just archived has its structurally-stuck entry cleared (or kept on a
  // failed resolve) by trackArchiveResult's clearResidue (#4202); a kept
  // entry's path is now gone, so the call below retries its resolve in this
  // same pass; a landed retry drops the entry, a failed one keeps it (#4209)
  // for later passes until the RESIDUE_RETRY_LIMIT-th failed retry. A real
  // GitHub write (closing an escalated record) belongs behind the same dry-run
  // guard every other outward write in this module already respects.
  // #4180: its resolve failures come back (a kept entry also carries its own
  // `lastResidueError`) for the caller to report.
  const residueErrors = dryRun ? [] : pruneResidueFailures(root, residueRepo, { runner }).failures;

  // #4421: counted after every archival above, so a dir this pass archived is not in it. Absent
  // (never 0) on a dry run — nothing moved, the count would overstate — and when the dir is unreadable.
  const ownerlessNonClean = dryRun ? null : countOwnerlessNonClean(root);

  // #3977: the one read of RUN_AUTO_CLOSE_REPORT_ONLY. In this release the
  // disposition pass only reports — it writes nothing to any run dir. #3978
  // replaces the `null` arm with the act path and deletes the constant.
  const runDispositions = RUN_AUTO_CLOSE_REPORT_ONLY
    ? reportRunDispositions({
      root, worktrees, verdicts, exclude: new Set(archived), prStates, integration, now: passNow, runVerdict,
    })
    : null;
  return {
    archived, skipped, archiveCommits, residuePlan, residueErrors, runDispositions, ...(ownerlessNonClean === null ? {} : { ownerlessNonClean }),
  };
}

module.exports = {
  archiveMerged, countOwnerlessNonClean, prefetchArchivePrStates, decideArchiveCore, unclosedRecords, readConsoleState, consoleResidue, consoleAckRemedy, filingRerunRemedy, digestRerunRemedy, rerunRemedies, consoleResidueHint, archiveRunDir, readArchiveCommit, archiveCommitLine, pinnedGit, listSpecDirs,
  isStaleDir, classifyRunDir,
  isAdHocStandaloneMint, isAdHocIntrinsicSkip, ADHOC_INTRINSIC_STUCK_REASONS, archiveOrphanedMint, ORPHAN_MINT_TTL_MS, trackArchiveResult,
  localHasMerge, ownEventRecency, STALE_INTERRUPTED_TTL_MS,
  ADHOC_SUPERSEDED_TTL_MS, ADHOC_SESSION_ENDED_GRACE_MS, isMainCheckoutAdHoc, recordedWorktreeIsMainCheckout, adHocSessionLiveness, defaultRunVerdict,
  isStructurallyStuck, trackStuckSkip, STRUCTURALLY_STUCK_TTL_MS, STRUCTURALLY_STUCK_REASONS,
  isArchivedPendingTrackedMove, archivedPendingTrackedMoveCommand, archiveRunCommand,
  compareWorkTwin, resolveIdenticalWorkTwin, listFilesRecursive,
  isClosedSlugStuck, recordNumbersFromSlug, runRecordSet, inFlightRecords,
  listStagedItems, hasStagedItems, consoleReplacedByAutoMerge,
  reportRunDispositions, verdictAtGuard, RUN_AUTO_CLOSE_REPORT_ONLY,
  refusal, TIEBREAK_COVERAGE_HINT, CANT_TELL_UNFILED_HINT, unfiledCantTellFindings,
};
