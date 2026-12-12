// bin/lib/hooks/pre-tool-use.js — E1: working-directory discipline (block tier)
// + the worktree-required policy gate (run-independent; see below).
// Denies ONLY on a provable mismatch. Ambiguity -> allow: a false-positive
// freeze in an unattended run is worse than a missed catch (E2 still records).
// "Provable" includes ownership: a deny requires the commit to come from the
// session that recorded the worktree (or identity to be unavailable on either
// side, which preserves the pre-stamp behavior). A commit from a DIFFERENT
// session — e.g. unrelated fix work in the main checkout while a pipeline runs
// elsewhere — is not provably this run's work: allow, warn, log.
//
// Deny signal: every return below — including a deny — sets `exit: 0`. A
// PreToolUse deny is communicated entirely via `hookSpecificOutput.
// permissionDecision: 'deny'` on stdout, not via the process exit code; exit
// 2 is a separate, cruder mechanism (Claude Code reads only stderr for the
// block reason and does not also parse stdout JSON), which would silently
// drop the custom permissionDecisionReason built below. This has been the
// behavior since this file's first commit (362e209). Do not "fix" this by
// setting a non-zero exit on deny — CLAUDE.md and bin/hooks.js's header
// comment both now correctly describe this (exit is always 0; the deny
// signal lives only in the stdout JSON) after correcting an earlier version
// of both that claimed "the only deliberate non-zero outcome is the
// pre-tool-use deny," which never actually matched this module's real
// contract.
'use strict';
const fs = require('fs');
const path = require('path');
const {
  gitTargets, gitTargetsFrom, resolvedGitSegments, fileWriteTargets, mkdirTargets, WRITE_SHAPES, forEachCommandSegment, resolveGitCommand, resolveWriteTarget, powershellOpaqueCommand, processKillByName, keepLost,
  PIPELINE_STATE_DIR, namesPipelinesSegment,
} = require('./git-command');
const ctxLib = require('./context');
const policy = require('../policy');
const wtDetect = require('./worktree-detect');
const { resolveIntegrationBranch, preferRemoteTrackingRef, bareIntegrationName } = require('./worktree-reap');
const { runGit, FAILURE } = require('./git-exec');
const { parseNameStatusZ } = require('../git-z');
const { headerPathspecs, listHeaderDirs } = require('../run-header');
const { detectIntegrationModel, resolvePolicyConfig, HOOK_FORGE_PROBE_TIMEOUT_MS, FORGE_DEGRADE_MEMO_TTL_MS } = require('../policy-schema');
const { effectiveCeiling, bookkeepingPermissions } = require('../issues/autonomy');
// toPosix: git always reports/accepts forward-slash paths regardless of
// platform — used for GATE_COVERAGE's prose-facing rendering and for comparing
// against `git diff --cached --name-only` output in isPolicyOnlyCommit below.
const { isPathContained, escapeRegExp, toPosix } = require('../shared-primitives');
const { hasClaimLogFor } = require('../log-decision/claim-log');
const { readWorkBackend } = require('../work-backend');
// Every realpath resolution in this file goes through canonicalRealpath (#3682); lexical containment checks (isPipelineBookkeeping) resolve nothing.
const { resolveLeaf, canonicalRealpath, lstatType } = require('../path-guard');

// #4149, #4303: the options the worktree-required, E1 and teardown walks pass the shell scanner. A
// walk that carries more distinct cwds than its cap (brace groups and substitution tails whose scope
// end it cannot place) has lost the cwd bash is in, and collapses, failing closed, to a lost cwd
// rooted at this repo's main checkout and one at the walk's own cwd. Every target resolved from
// there carries `lost: true` beside a stand-in path (a relative target from the main-checkout root
// resolves to that root): the teardown gate denies on the marker, checkWorktreeRequired denies on it
// in a session whose own repo has worktree-always on and otherwise checks base's readings of the
// command (the known targets the scanner reports beside it), and E1 checks the stand-in and the
// readings as ordinary targets, as base checked its collapsed paths. checkPipelineShadowGuard passes
// none, so its collapse keeps the lost cwd at the walk's own cwd alone. Resolved only when a walk
// overflows (wtDetect.mainCheckoutRoot walks the fs).
function walkOptions(cwd) {
  return { overflowCwd: () => (cwd ? wtDetect.mainCheckoutRoot(cwd) || cwd : null) };
}

// context.js's, the one fallback gh-read-gate.js's lines share.
const { pluginRoot } = ctxLib;

// The helpers only a hook event calls take the event's env and have no process.env default: a call
// that leaves it out is a programming error (ctxLib.assertEnvObject), never a silent read of the real environment.

// The gate's two path-prefix/path-identity exemptions. `.claude-tweaks/pipelines/`
// holds plugin-owned pipeline bookkeeping — run config, the auto-decision log,
// staged proposals — which is gitignored (except *-tidy-standalone*/
// *-sweep-standalone* audit files, #1493/#1494 — the exemption is
// path-prefix-based either way) and is not
// the project work this gate exists to isolate. `.claude-tweaks/policy.yml` is the second: the one
// file a session legitimately needs to edit from a non-isolated checkout in
// order to CONFIGURE the very gate that would otherwise deny every other
// write there (spec #537) — see isPolicyFile below for how its comparison
// stays symlink-safe.
//
// Why the pipelines exemption is load-bearing TODAY: run directories are
// anchored to the MAIN checkout at creation (`_shared/pipeline-run-dir.md`,
// Anchoring), so a pipeline running inside a worktree writes config.yml /
// decisions.md / events.jsonl / staged/ to a path OUTSIDE its own isolated
// checkout, by design — that anchoring is what stops a worktree ever holding
// the only copy of a run's audit trail, and what makes automatic worktree
// reaping safe. Without this exemption the gate denies every one of those
// writes on every worktree-always project, and the audit trail is lost at the
// source rather than at teardown.
//
// The pipelines exemption's ORIGINAL justification (#138) was different:
// /wrap-up used to copy a run's audit state out of the worktree just before
// removing it, and that copy-out needed to write into the main checkout. That
// step was deleted once anchoring made it unnecessary. The reason changed;
// the exemption did not — do not read the dead justification as evidence this
// can be removed. PIPELINE_STATE_DIR itself is defined in git-command.js
// (imported above), whose lost-cwd trail spells the same directory (#4303).

const POLICY_FILE = path.join('.claude-tweaks', 'policy.yml');

// #959: the one documented worktree-local exception (_shared/pipeline-run-dir.md's
// Anchoring section, "work/{n}-spec.md is the exception"). Matches the tail of a
// pipeline-run-relative path (i.e. with the run-id segment already stripped) against
// either the single-record shape (`work[/{n}-spec.md]`) or the multi-record shape
// (`spec-{slug}/work[/{n}-spec.md]`) — the directory form covers a `mkdir -p` target,
// the file form covers the Write/heredoc target. Deliberately narrow: it does NOT match
// any other file inside `work/`, nor anything below `spec-{slug}/` besides `work/`,
// so the carve-out cannot be used to shadow-write arbitrary pipeline state into a
// worktree — only the one tracked, committed-on-branch artifact this section documents.
const WORK_SPEC_TAIL_RE = /^(?:spec-[^/\\]+[/\\])?work(?:[/\\]\d+-spec\.md)?$/;

// #1493/#1494: the second documented worktree-local exception — a
// `*-tidy-standalone*`/`*-sweep-standalone*` run's `decisions.md`, `report.md`,
// and `staged/**` are the exact three shapes `.gitignore`'s block un-ignores
// (top-level pipelines depth only, never spec-*/-nested — see that block's own
// comment) so `tidy/step-7-5-worktree-always.md`'s pr-first mirror-then-commit
// procedure can land the run's audit trail on the worktree's own branch instead
// of only the main-checkout copy. Keyed on the run-dir NAME (new for this
// guard, unlike WORK_SPEC_TAIL_RE which is tail-only) — anchored so a
// `spec-{slug}` nesting or an `archive/` parent can never match, since
// `runDirName` is always the top-level segment (relParts[0]) by construction.
const STANDALONE_AUDIT_RUN_RE = /-(?:tidy|sweep)-standalone/;
const STANDALONE_AUDIT_TAIL_RE = /^(?:decisions\.md|report\.md|staged(?:[/\\].+)?)$/;

// The single machine-readable statement of what the worktree-always gate
// covers. `skills/_shared/policy-schema-coverage.md`'s `worktree-always`
// coverage block is its prose counterpart, and tests/hooks-gate-coverage.test.js
// asserts the two agree — so widening this constant fails a test until that
// block is updated. Every other skill file cites that block rather than
// restating the list.
//
// Why the binding exists: this set was widened twice on 2026-07-20 (push in
// c8f929e1, cp/mv/tee in cab6142b) and no commit swept the prose describing
// it. Four skill files went on documenting the pre-widening gate, two of them
// prescribing procedures that the widened gate denies (#138).
// Each field is read by the code below (or, for bashWriteShapes, re-exported
// from the module that implements it) — never a parallel hand-kept list, which
// is the drift this whole binding exists to prevent.
const GATE_COVERAGE = Object.freeze({
  tools: Object.freeze(['Edit', 'Write', 'NotebookEdit']),
  // #976 (IL-141): widened to include git-command.js's PLUMBING_WRITE_SUBCOMMANDS
  // (mv, rm, update-ref, apply) — see that constant's own header comment for
  // why these four and not a broader set. A git-plumbing write outside the
  // isolated worktree now trips the same E1/worktree-always enforcement a
  // commit/push would, closing the bypass IL-141 documented.
  gitActions: Object.freeze(['commit', 'push', 'mv', 'rm', 'update-ref', 'apply']),
  bashWriteShapes: WRITE_SHAPES,
  // #3080: bare shell redirection has no command word, so it is not part of
  // bashWriteShapes — git-command.js's redirectWriteTargets (called from
  // fileWriteTargets for every segment, not gated by WRITE_SHAPES) and
  // bash-prefilter.js's hasFileRedirection both recognize these operator
  // spellings (fd-prefixed forms like `2>`/`1>>` are the same operators with
  // a leading file-descriptor number, not a separate spelling). `>&` (#4303)
  // is the csh form `>& file`, which writes the file; `>&2` and `2>&1`, the
  // same characters with a descriptor after them, write nothing.
  bashRedirections: Object.freeze(['>', '>>', '>|', '&>', '&>>', '>&']),
  // These have their own prose-binding block — skills/_shared/policy-schema-coverage.md's
  // "Teardown gate coverage" section (tests/hooks-gate-coverage.test.js pins
  // the two) — deliberately separate from the worktree-always block above,
  // so widening either gate never requires touching the other's prose.
  teardownTools: Object.freeze(['ExitWorktree']),
  teardownGitCommands: Object.freeze(['worktree remove']),
  // #4451: gated only when their argument is a worktree's bare name.
  teardownNameLookupGitCommands: Object.freeze(['worktree move', 'worktree lock']),
  // The two exemptions above (paths) plus the allowlisted-commit rule (see
  // POLICY_COMMIT_ALLOWLIST / isPolicyOnlyCommit below). `paths[0]` carries a
  // trailing slash to mark it as a PREFIX; `paths[1]` is an exact-file match.
  // `target` (#1395) is a third kind again: not a fixed path at all, but a
  // per-write git query (isUntrackedOrIgnored) — see that function's own
  // header comment for exactly what it proves before exempting a target, and
  // for why this reads `gitignored` rather than the issue's originally-asked
  // `untracked-or-ignored`: the standalone untracked-but-not-ignored branch
  // was built, then reverted, after it proved unsafe against real tests.
  exemptions: Object.freeze({
    paths: Object.freeze([`${toPosix(PIPELINE_STATE_DIR)}/`, toPosix(POLICY_FILE)]),
    commit: 'policy-only',
    push: 'delete-only or ff-integration-branch',
    target: 'gitignored',
  }),
});

// Fails CLOSED, deliberately: anything this cannot prove sits under the repo's
// own .claude-tweaks/pipelines/ is NOT exempt and falls through to the deny.
// A relative path is unprovable here (the cwd it would resolve against is not
// necessarily the one the write executes in), so it is never exempt — matching
// resolveWriteTarget's own "never fabricate a target you can't prove" posture
// in git-command.js.
function isPipelineBookkeeping(repoRoot, targetPath) {
  if (!repoRoot || typeof targetPath !== 'string' || !targetPath) return false;
  if (!path.isAbsolute(targetPath)) return false;
  return isPathContained(path.resolve(targetPath), path.join(repoRoot, PIPELINE_STATE_DIR));
}

// Resolves a write TARGET the way an already-existing file or symlink chain
// actually behaves: if something exists at this path, follow it all the way
// (realpath follows every symlink, including the final component) —
// an Edit/Write through a symlink acts on whatever it ultimately points at.
// If nothing exists there yet (Write creating a brand-new file), there is no
// leaf to follow: resolve only the parent directory and keep the literal
// basename. A path that EXISTS but is an unresolvable (dangling/escaping)
// symlink is never treated as "doesn't exist yet" — that would let a symlink
// swap masquerade as a fresh Write and slip through the parent-only fallback
// meant for genuinely new files. Non-absolute/empty/non-string input is
// unprovable, matching isPipelineBookkeeping's own posture above.
function realTarget(targetPath, { fsImpl } = {}) {
  if (typeof targetPath !== 'string' || !targetPath || !path.isAbsolute(targetPath)) return null;
  const resolved = path.resolve(targetPath);
  // Both sides of isPolicyFile resolve through path-guard's .native default, so
  // a mis-cased path compares equal to the on-disk casing (#3495).
  const leaf = resolveLeaf(resolved, { fsImpl });
  if (leaf.state === 'resolved') return leaf.path;
  if (leaf.state === 'dangling') return null;
  // 'missing' and 'unreadable' both keep the parent-only path: the pre-#3417
  // code treated every lstat failure as "nothing there yet". It is a write
  // target, so the write itself fails on the same EACCES.
  const parentReal = canonicalRealpath(path.dirname(resolved), { fsImpl });
  if (!parentReal) return null;
  return path.join(parentReal, path.basename(resolved));
}

// Resolves the CANONICAL reference location for a repo-relative path —
// {repoRoot}/{relPath} — WITHOUT ever following a symlink that might have
// replaced the leaf itself; only the parent directory is realpath'd. This
// asymmetry against realTarget above (which follows everything) is what
// stops an attacker from replacing .claude-tweaks/policy.yml with a symlink
// to somewhere writable: if both sides resolved the leaf, they would
// trivially agree on the forged destination. This side always means
// "whatever is literally at {relPath}", never wherever a swapped-in symlink
// currently points.
//
// The one refinement (#3495): when the leaf is a REGULAR file (lstat type
// 'file' — not a symlink, not missing), it is canonicalised too, so its
// on-disk casing (a policy file stored as `Policy.yml` on a case-insensitive
// volume) matches what realTarget returns. A symlink leaf or a missing leaf
// keeps the literal basename — that is the symlink-swap protection.
function canonicalRepoPath(repoRoot, relPath, { fsImpl } = {}) {
  if (!repoRoot) return null;
  const joined = path.join(repoRoot, relPath);
  const parentReal = canonicalRealpath(path.dirname(joined), { fsImpl });
  if (!parentReal) return null;
  if (lstatType(joined, { fsImpl }).type === 'file') {
    const leafReal = canonicalRealpath(joined, { fsImpl });
    if (leafReal) return leafReal;
  }
  return path.join(parentReal, path.basename(joined));
}

// The gate's second exemption (see the header comment above
// PIPELINE_STATE_DIR): Edit/Write/NotebookEdit targeting the repo's own
// .claude-tweaks/policy.yml, compared as fully-resolved real paths — exact
// equality only, never containment — so a symlink ALIAS to policy.yml
// resolves to the same allow and policy.yml itself being SWAPPED for a
// symlink elsewhere resolves to the same deny (see canonicalRepoPath).
function isPolicyFile(repoRoot, targetPath, { fsImpl } = {}) {
  const real = realTarget(targetPath, { fsImpl });
  if (!real) return false;
  const canonical = canonicalRepoPath(repoRoot, POLICY_FILE, { fsImpl });
  if (!canonical) return false;
  return real === canonical;
}

// The third path exemption (#1395): an exemptible write target (see
// `exemptible` in checkWorktreeRequired below — file-tool targets AND Bash
// write-shape targets both qualify, unlike isPolicyFile's fileTool-only
// scope) whose fully-resolved path is git-ignored in its OWN repo. Real-world
// motivation: a gitignored runtime `.env` a docker compose in the main
// checkout reads is not the project work this gate isolates, even though
// writing it looks identical, mechanically, to a genuine wrong-checkout code
// write. `cp realfile.js .env` still resolves correctly here because the
// caller passes only the write's TARGET path — `.env` — never the source; a
// tracked source file is never exempted by association with an untracked
// destination.
//
// git check-ignore -q's exit codes (verified empirically, since this file's
// header comment on the gotcha warns not to assume): 0 = ignored, a
// definitive positive. 1 with NO stderr = a normal negative ("not ignored" —
// not a git failure). Anything else — a non-zero exit that DID produce
// stderr, e.g. exit 128 "fatal: ... is outside repository" or "Invalid
// path" — is a real git failure, indeterminate about the answer this
// function needs: fails closed, matching isPipelineBookkeeping's own posture
// just above.
//
// DELIBERATELY NOT IMPLEMENTED: a standalone "untracked, but NOT git-ignored"
// branch via `git ls-files --error-unmatch`, despite the issue's (#1395)
// literal ask for one. Built and empirically tested during triage, then
// reverted after it broke three existing, deliberately-designed security
// tests (`tests/hooks-policy-exemption.test.js`'s "Edit to CLAUDE.md stays
// denied", "policy.yml SWAPPED for a symlink escaping elsewhere resolves to
// denied", and "a Bash WRITE SHAPE (tee/cp) targeting policy.yml stays
// denied") — proving the hazard is real, not hypothetical. The root cause:
// git has NO signal that distinguishes "a legitimate untracked deploy/scratch
// artifact" from "real, valuable project content that simply has not been
// `git add`ed yet" — both read back identically from `ls-files
// --error-unmatch` (a non-zero exit, no matching index entry), regardless of
// whether the path exists on disk. Trusting "untracked" alone as a signal
// would blanket-exempt (a) every not-yet-`git add`ed file created during
// ordinary iterative development — the single most common real-world state
// of new project work, not an edge case — and (b) any write whose LITERAL
// target path happens to coincide with an untracked enforcement-relevant
// file, including `.claude-tweaks/policy.yml` itself before its first commit
// (undermining both isPolicyFile's fileTool-only Bash-write-shape gating,
// spec #537 Non-Goals, and its symlink-swap identity defense, since neither
// check-ignore nor ls-files follow symlinks — they answer for the literal
// pathname, not the swapped-in target). No git-observable heuristic (parent
// directory has no tracked siblings, no history for the path, etc.) closes
// this gap without inventing arbitrary, unlisted logic. This finding is
// recorded on #1395 and in this build's PR description rather than silently
// narrowing the implementation without a trace — the issue's own
// conservatism directive ("fail closed on any ambiguity, never widen the
// exemption beyond exactly what the acceptance criteria specify") takes
// precedence over the literal "untracked-file allow" acceptance criterion
// where the two conflict.
//
// Absolute-path-only, like isPipelineBookkeeping and realTarget: a relative
// path is unprovable (the cwd it would resolve against is not necessarily
// the one the write executes in), so it is never exempt.
function isUntrackedOrIgnored(repoRoot, targetPath, { env } = {}) {
  ctxLib.assertEnvObject(env, 'isUntrackedOrIgnored');
  if (!repoRoot || typeof targetPath !== 'string' || !targetPath) return false;
  if (!path.isAbsolute(targetPath)) return false;
  const resolved = path.resolve(targetPath);

  const ignoreCheck = runGit(['check-ignore', '-q', resolved], repoRoot, { env });
  if (ignoreCheck.failure === null) return true; // ignored
  // Not a clean "not ignored" negative -> indeterminate/fatal -> not exempt.
  if (ignoreCheck.failure !== FAILURE.GIT_ERROR || ignoreCheck.stderr) return false;
  return false; // not ignored -> not exempt (see the header comment above)
}

// The commit exemption's allowlist grammar (spec #537 Deliverables): admits
// EXACTLY `git commit` plus one-or-more -m/--message args and an optional
// --no-verify, in any order, nothing else — no other flag, no pathspec, no
// shell operator, no env-var prefix, no path to git. Default-deny by
// construction: there is no disqualifying-flag list to maintain, because
// anything not spelled out here simply fails to match.
const CQ_SINGLE = "'[^']*'";
const CQ_DOUBLE = '"[^"$`\\\\]*"'; // no $, backtick, or backslash inside
const CQ_BARE = '[A-Za-z0-9._:/#-]+';
const CQ_ARG = `(?:${CQ_SINGLE}|${CQ_DOUBLE}|${CQ_BARE})`;
const CQ_MSG = `(?:-m\\s*${CQ_ARG}|--message(?:=|\\s+)${CQ_ARG})`;
const CQ_TOKEN = `(?:${CQ_MSG}|--no-verify)`;
const POLICY_COMMIT_ALLOWLIST = Object.freeze(new RegExp(
  `^\\s*git\\s+commit(?:\\s+${CQ_TOKEN})*\\s+${CQ_MSG}(?:\\s+${CQ_TOKEN})*\\s*$`,
));

// Allowlist-match first (pure regex, no spawn); only a match pays for a git
// query, and only that query's result decides the exemption — a staged set
// of exactly one entry, .claude-tweaks/policy.yml, whose status is an Add,
// Modify, or Delete. `--name-status` rather than `--name-only`, deliberately:
// `--name-only` collapses a rename to its single destination line, so
// `git mv <tracked-file> .claude-tweaks/policy.yml` (ungated — neither a
// commit/push nor a WRITE_SHAPE) on a repo where policy.yml is not yet in
// HEAD reads as "exactly policy.yml staged" and smuggles arbitrary tracked
// content into the enforcement file (review finding). The read passes `-z`
// (NUL-delimited, paths unquoted — see git-z.js) and `parseNameStatusZ` turns
// it into `{ status, paths }` records: a rename renders as
// `R<score>\0old\0new\0` under --name-status, a record with two paths, and is
// rejected on its status letter; likewise Copy (C) and type-change (T).
// Wrapped so any exception from the git spawn can never propagate out of this
// hook (this file's header: never throw) — it falls through to "not exempt"
// instead.
const POLICY_COMMIT_STATUSES = new Set(['A', 'M', 'D']);
function isPolicyOnlyCommit(command, cwd, { env } = {}) {
  ctxLib.assertEnvObject(env, 'isPolicyOnlyCommit');
  if (typeof command !== 'string' || !POLICY_COMMIT_ALLOWLIST.test(command)) return false;
  try {
    const { stdout, failure } = runGit(['diff', '--cached', '--name-status', '-z'], cwd, { raw: true, env });
    if (failure !== null || typeof stdout !== 'string') return false;
    const records = parseNameStatusZ(stdout);
    if (records.length !== 1) return false;
    const { status, paths } = records[0];
    // Exactly one path — a rename/copy record carries two.
    if (paths.length !== 1) return false;
    return POLICY_COMMIT_STATUSES.has(status) && paths[0] === toPosix(POLICY_FILE);
  } catch {
    return false;
  }
}

// The delete-only push exemption's allowlist grammar (spec #658, Deliverable
// 1's decision: EXEMPT): admits EXACTLY `git push <remote> --delete <branch>`
// or `git push <remote> :<branch>` — one remote, one branch, nothing else —
// no other flag, no shell operator (&&, ;, |, $(), backticks), no env-var
// prefix, no path to git other than the bare word. One optional leading
// `-C <path>` (quoted or bare, the same CQ_ARG rules as every other token
// here — so no `$`, backtick, or backslash in a double-quoted path, and no
// second `-C`) is admitted between `git` and `push` (#3900): `-C` only picks
// the directory the same delete-only push runs in, so it adds no command
// shape the grammar did not already admit. Mirrors
// POLICY_COMMIT_ALLOWLIST's whole-command, default-deny-by-construction
// discipline directly: a compound command or an extra flag/positional simply
// fails to match, the same way a compound commit does above. Unlike the
// commit exemption, this needs no extra git query — a branch-delete push's
// ref target is fully determined by the command text alone (a commit's
// staged content is not), so the regex match is the whole check.
const DELETE_ONLY_PUSH_ALLOWLIST = Object.freeze(new RegExp(
  `^\\s*git\\s+(?:-C\\s+${CQ_ARG}\\s+)?push\\s+${CQ_ARG}\\s+(?:--delete\\s+${CQ_ARG}|:${CQ_BARE})\\s*$`,
));

function isDeleteOnlyPush(command) {
  return typeof command === 'string' && DELETE_ONLY_PUSH_ALLOWLIST.test(command);
}

// The integration-branch fast-forward push exemption (#2542): admits EXACTLY
// `git push <remote> <branch>` — one remote, one branch, nothing else — no
// `--force`/`-f`, no `+`-prefixed refspec, no `:`-refspec, no other flag, no
// shell operator, no env-var prefix, no path to git other than the bare
// word. Same default-deny-by-construction grammar as the delete-only
// exemption above; unlike that one, this needs a live git query — a
// fast-forward is a fact about ref state, not something the command text
// alone can prove.
const INTEGRATION_BRANCH_PUSH_RE = Object.freeze(new RegExp(
  `^\\s*git\\s+push\\s+(${CQ_ARG})\\s+(${CQ_ARG})\\s*$`,
));

function unquoteCqArg(raw) {
  if (raw.length >= 2) {
    if (raw[0] === "'" && raw[raw.length - 1] === "'") return raw.slice(1, -1);
    if (raw[0] === '"' && raw[raw.length - 1] === '"') return raw.slice(1, -1);
  }
  return raw;
}

// Only a push of the CANONICAL integration branch qualifies, resolved the
// same way the materialize-commit range check below resolves it (policy
// `integration-branch:` key, else a local main/master probe) — never
// re-derived from the command text, so a command naming some OTHER branch is
// correctly left to fall through to the deny below on its own, by simple
// name mismatch. No remote-tracking ref to compare against, or the branch is
// not actually an ancestor of it (not provably a fast-forward) — not exempt,
// the same fail-closed posture as every other check in this file.
function isIntegrationBranchFastForwardPush(command, cwd, { env } = {}) {
  ctxLib.assertEnvObject(env, 'isIntegrationBranchFastForwardPush');
  if (typeof command !== 'string') return false;
  const m = command.match(INTEGRATION_BRANCH_PUSH_RE);
  if (!m) return false;
  const remote = unquoteCqArg(m[1]);
  const branch = unquoteCqArg(m[2]);
  if (remote !== 'origin') return false;
  const bound = resolveIntegrationBranch(cwd, undefined, { env }) || resolveLocalDefaultBranchBound(cwd, { env });
  if (!bound || branch !== bareIntegrationName(bound)) return false;
  const remoteRef = `refs/remotes/origin/${branch}`;
  const { failure: refMissing } = runGit(['rev-parse', '--verify', '--quiet', remoteRef], cwd, { env });
  if (refMissing) return false;
  const { failure } = runGit(['merge-base', '--is-ancestor', remoteRef, branch], cwd, { env });
  return !failure;
}

// Kept returning `string | null` — E1's own callers below compare toplevels for
// a PROVABLE mismatch and already resolve any falsy value to allow, so the
// indeterminate/negative distinction that repoInfo now draws would change no
// decision here. (The worktree gate is the caller that needed it.)
function toplevel(dir, { env } = {}) {
  ctxLib.assertEnvObject(env, 'toplevel');
  return runGit(['rev-parse', '--show-toplevel'], dir, { env }).stdout;
}

// Shared shape for every PreToolUse deny below (checkTeardownGate,
// checkWorktreeRequired, runInner's E1) — same hookEventName/
// permissionDecision wrapper each time, differing only in the reason text.
// exit stays 0 on a deny; see this file's header comment for why.
function denyResult(reason) {
  return {
    exit: 0,
    json: {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    },
  };
}

// The write target named by a file-mutation tool (GATE_COVERAGE.tools), or
// null when the tool is not one of them or carries no string path. Only the
// input FIELD name varies per tool, so every gate below that inspects a file
// target resolves it through here rather than restating the NotebookEdit
// special case three times. Returns the string verbatim — including `''`,
// which each caller already treats as "no usable target" on its own.
function fileToolTargetPath(toolName, toolInput) {
  if (!GATE_COVERAGE.tools.includes(toolName)) return null;
  const field = toolName === 'NotebookEdit' ? 'notebook_path' : 'file_path';
  const target = toolInput && toolInput[field];
  return typeof target === 'string' ? target : null;
}

// #4451: git also takes a worktree's bare name — any trailing run of whole path components that
// exactly one registered worktree ends with (`y`, `parent/y`). Returns that worktree's path, or
// null when none or several match (git refuses those) or git cannot be asked.
function worktreeByName(dir, name, env) {
  const list = runGit(['worktree', 'list', '--porcelain'], dir, { env }).stdout;
  if (!list) return null;
  const ignoreCase = runGit(['config', '--type=bool', 'core.ignorecase'], dir, { env }).stdout === 'true';
  const fold = (s) => (ignoreCase ? s.toLowerCase() : s);
  const suffix = `/${fold(name)}`;
  const matches = list.split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
    .filter((p) => fold(p).endsWith(suffix));
  return matches.length === 1 ? matches[0] : null;
}

// The worktree argument of `git worktree remove|move|lock`, or null when the shape is in doubt.
// `--`, like `--force`/`-f`, is a flag/terminator, never the path itself.
function worktreeArgument(sub, args) {
  const rest = [];
  for (let j = 0; j < args.length; j += 1) {
    if (['--force', '-f', '--'].includes(args[j])) continue;
    if (sub === 'worktree lock' && args[j] === '--reason') { j += 1; continue; }
    if (sub === 'worktree lock' && String(args[j]).startsWith('--reason=')) continue;
    rest.push(args[j]);
  }
  const positionals = sub === 'worktree move' ? 2 : 1; // move takes <worktree> <new-path>
  if (rest.length !== positionals || typeof rest[0] !== 'string' || rest[0].startsWith('-')) return null;
  return rest[0];
}

// Resolves the worktree path(s) a teardown call targets, or [] when none can
// be determined confidently — teardownTargets never fabricates a target;
// checkTeardownGate below treats an empty result as allow.
//
// ExitWorktree: Task 0 (spec #373) captured the real PreToolUse payload and
// cross-checked it against ToolSearch's own loaded schema for the tool —
// `tool_input` is exactly `{action, discard_changes}`, structurally with NO
// path field at all (not just absent from the one sampled call). A
// design sketch for this gate carried an explicit-path branch as a
// hedge against that being unmeasured; per the pinned findings it is
// dead code for the real payload, so it is dropped here rather than kept
// unreachable. The only usable signal is the hook's own `cwd`, which Task 0
// also confirmed fires INSIDE the worktree being exited — PreToolUse runs
// before the tool's effect takes place, so this is always the worktree in
// teardown, never a post-exit directory. Resolved to its containing toplevel.
// Gated on `action === 'remove'` only — `action: 'keep'` (or anything else)
// is non-destructive (the worktree stays on disk; only cwd is restored), so
// it must never even become a candidate target, let alone get denied with a
// deny reason that would be factually false for it (whole-branch review
// CRITICAL 2, spec #373).
//
// Bash: ONLY the narrow `git worktree remove [--force|-f|--] <path>` shape,
// parsed per shell segment via git-command.js's own forEachCommandSegment —
// which also tracks `cd` across segments, so `cd <dir> && git worktree
// remove <relative>` resolves against the post-cd cwd instead of being
// missed entirely (whole-branch review IMPORTANT 4). This deliberately does
// not extend the compound-command surface #174 tracks. Any other flags,
// multiple positionals, or parse doubt skip that segment; never fabricate a
// target — ambiguity resolves to allow.
// #4451: a relative argument naming nothing on disk is looked up as a worktree name
// (worktreeByName). `worktree move`/`lock` yield a target only through that lookup.
// Each entry carries `source` ('exitworktree' | 'bash') alongside the
// resolved `path` — checkTeardownGate's own-cwd guard (#693) below applies
// ONLY to the 'bash' source: ExitWorktree always resolves to ctx.cwd's own
// toplevel (see the block comment above this function) and IS the sanctioned
// own-cwd removal path, so the same "target is my own cwd" shape must never
// deny it the way it denies a raw `git worktree remove`.
// `pathImpl` (#4281, default `path`) is the path module every cd and the target resolve through,
// injected so a path.win32 pin proves the Windows shape on any host.
function teardownTargets(ctx, { pathImpl } = {}) {
  const toolName = ctx.input && ctx.input.tool_name;
  const toolInput = ctx.input && ctx.input.tool_input;
  if (GATE_COVERAGE.teardownTools.includes(toolName)) {
    if (!toolInput || toolInput.action !== 'remove') return [];
    const top = toplevel(ctx.cwd, { env: ctx.env });
    return top ? [{ path: top, source: 'exitworktree' }] : [];
  }
  if (toolName !== 'Bash' || !toolInput || typeof toolInput.command !== 'string') return [];
  const out = [];
  const cwd = ctx.cwd;
  forEachCommandSegment(toolInput.command, cwd, (toks, effCwd, quoting) => {
    // Shares gitTargets' own findGitLead -> skipGlobalFlags preamble via
    // resolveGitCommand: findGitLead reads the command word through
    // git-command.js's commandWord, past assignment words, redirections and
    // the stripped prefixes (git-command.js's STRIPPED_PREFIX_WORDS, with
    // their options, #4448) to find
    // the real git/.../git lead token — a bare
    // `toks[0] !== 'git'` check misses every wrapped form (#1308) — and
    // skipGlobalFlags then walks past any global flag ahead of the
    // subcommand (-C, -c, --exec-path, --namespace, --git-dir, --work-tree,
    // or an unrecognized `-...` flag), which used to defeat this parser
    // entirely when it only checked for a literal `-C`, silently allowing
    // `git -c foo=bar worktree remove <path>` past the gate.
    const resolved = resolveGitCommand(toks, effCwd, quoting.pathImpl, quoting);
    if (!resolved) return; // not git, or unprovable, or cwd unknown with no provable -C
    const { index: i, dir, lost } = resolved;
    // Derived from GATE_COVERAGE.teardownGitCommands rather than a hardcoded
    // comparison, so the constant stays load-bearing (see tools/gitActions
    // above) instead of a parallel hand-kept list nothing reads (#hooks-gate-coverage).
    if (typeof toks[i] !== 'string' || typeof toks[i + 1] !== 'string') return;
    const sub = `${toks[i]} ${toks[i + 1]}`;
    const removes = GATE_COVERAGE.teardownGitCommands.includes(sub);
    if (!removes && !GATE_COVERAGE.teardownNameLookupGitCommands.includes(sub)) return;
    const arg = worktreeArgument(sub, toks.slice(i + 2));
    if (arg === null) return; // unconfident -> allow
    // The same resolver as every write target (#4281): an unprovable value ($VAR, ~, a
    // cross-drive D:wt under win32) is no target, never a literal child of `dir`.
    const target = resolveWriteTarget(dir, arg, quoting.pathImpl);
    if (!target) return;
    const relative = !quoting.pathImpl.isAbsolute(arg);
    // #4303: a relative path from a cwd the walk lost (past git-command.js's CWD_SET_CAP) names
    // no directory the gate can place; `path` is the lost cwd's stand-in and `lost` says so. An
    // absolute path does not depend on the cwd and keeps the ordinary checks.
    if (lost && relative) {
      if (removes) out.push({ path: target, source: 'bash', lost: true });
      return;
    }
    const named = relative && !fs.existsSync(target) ? worktreeByName(dir, arg, ctx.env) : null;
    if (removes) out.push({ path: named || target, source: 'bash' });
    else if (named) out.push({ path: named, source: 'bash', command: sub });
  }, keepLost({ ...walkOptions(cwd), pathImpl })); // keepLost: the walk's lost cwd reaches resolveGitCommand, which reports it
  return out;
}

// The teardown gate itself: denies (or, for a provably foreign-owned run,
// warns) an ExitWorktree/`git worktree remove` call that targets a worktree
// still assigned to a non-terminal pipeline run. Mirrors E1's own
// deny/foreign-session/allow shape below, at the teardown boundary instead of
// the commit boundary.
//
// `teardownWarnings` (out-parameter, mirrors `indeterminateTargets` on
// checkWorktreeRequired below): a foreign-owned hit is collected here and the
// loop CONTINUES rather than returning — an early return on the warn path
// used to short-circuit runInner entirely, so a compound `git worktree
// remove <foreign-wt> && git commit -m x` skipped the worktree-always check
// on the trailing commit (whole-branch review IMPORTANT 3). Only a genuine
// deny still returns early — a deny is the one outcome where evaluating
// anything further is pointless (the call is blocked).
function checkTeardownGate(ctx, teardownWarnings = [], deps = {}) {
  const fsImpl = deps.fsImpl;
  const targets = teardownTargets(ctx);
  if (!targets.length) return {};
  // A run whose recorded `worktree` IS the main checkout (a bad record, or a
  // current-branch-strategy run) must never deny an ExitWorktree/`worktree
  // remove` call issued AT the main checkout — there is no worktree to
  // orphan there, and the deny message's "remove the worktree" framing would
  // be nonsensical (whole-branch review MINOR 6). Computed only when there is
  // at least one target, since it costs an fs walk on every hook call
  // otherwise.
  const mainRoot = canonicalRealpath(wtDetect.mainCheckoutRoot(ctx.cwd), { fsImpl });
  // Own-cwd guard (#693): resolved once per call, reused across targets.
  const cwdReal = canonicalRealpath(ctx.cwd, { fsImpl });
  for (const { path: target, source, lost, command = 'worktree remove' } of targets) {
    // #4303: a relative remove from a cwd the shell scanner lost (teardownTargets' `lost`) cannot
    // be shown not to be the session's own working directory, so the own-cwd guard below cannot
    // clear it: deny, before any check that would read the stand-in path as a real one.
    if (lost) {
      const { dir: lostDenialRunDir, attribution: lostAttribution } = ctxLib.resolveDenialRunDir(ctx);
      const lostTestTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
      ctxLib.appendEvent(
        lostDenialRunDir, 'wd-guard-refusal', { path: target, reason: 'own-cwd-removal', lost: true, ...lostTestTag }, lostAttribution,
      );
      return denyResult(
        `claude-tweaks teardown gate: this \`git worktree remove\` names a relative path after the command ` +
        `has changed directory more ways than the hook's shell scanner follows, so it cannot tell which ` +
        `worktree the path names, nor show it is not the current session's own working directory. Pass the ` +
        `worktree's absolute path (or split the command), or use \`ExitWorktree\` to remove the worktree the ` +
        `session is standing in (skills/wrap-up/cleanup-procedures.md Section C's Teardown ordering invariant).`,
      );
    }
    if (mainRoot && canonicalRealpath(target, { fsImpl }) === mainRoot) continue;

    // A raw Bash `git worktree remove` (never ExitWorktree — see teardownTargets'
    // header comment) whose target IS the session's own cwd, or a directory
    // containing it, deletes the shell's live working directory out from
    // under itself: the incident #693 documents. This fires independent of
    // any pipeline-run assignment below — a `close-run` already having run
    // (which lifts the assignment-based deny further down, see AC2 in
    // tests/teardown-gate.test.js) does nothing to stop the shell's own cwd
    // being pulled out from under it, which is exactly the gap that let the
    // incident's raw remove through. Ambiguity (unresolvable target or cwd)
    // still resolves to allow, matching this file's own posture throughout.
    if (source === 'bash') {
      const targetReal = canonicalRealpath(target, { fsImpl });
      if (targetReal && cwdReal && isPathContained(cwdReal, targetReal, { orEqual: true })) {
        // #2282: this deny previously left no friction-event trace at all —
        // unlike the assigned-run deny below (wd-deny), which was already
        // logged. Same ownedRun/stampAdHocRunDirForDenial rigor as that
        // sibling deny in this same function, for consistency within it.
        const { dir: ownCwdDenialRunDir, attribution: ownCwdAttribution } = ctxLib.resolveDenialRunDir(ctx);
        const ownCwdTestTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
        ctxLib.appendEvent(
          ownCwdDenialRunDir, 'wd-guard-refusal', { path: target, reason: 'own-cwd-removal', ...ownCwdTestTag }, ownCwdAttribution,
        );
        return denyResult(
          `claude-tweaks teardown gate: this \`git ${command}\` targets ${target}, which is the ` +
          `current session's own working directory (or an ancestor of it). Removing it deletes the ` +
          `shell's live cwd and leaves the session with no git context. Use \`ExitWorktree\` instead — ` +
          `it is the only sanctioned way to remove the worktree a session is standing in ` +
          `(skills/wrap-up/cleanup-procedures.md Section C's Teardown ordering invariant).`,
        );
      }
    }

    let exists = false;
    try { (fsImpl || fs).statSync(target); exists = true; } catch { /* gone */ }
    // Recorded-or-target path already gone from disk -> allow (fail-open).
    // Target and recorded assignment are the same path once matched, so
    // statting the target side covers both.
    if (!exists) continue;
    // #2783: an `-adhoc-standalone` dir never makes a worktree "assigned" — it
    // holds only friction events, nothing this gate protects, and must stay
    // non-terminal so friction-events.js can still read it after the removal.
    const hit = ctxLib.findRunByWorktreePath(ctx.cwd, target, { skipAdHoc: true, fsImpl });
    if (!hit || !hit.state) continue;
    const status = hit.state.status;
    if (status !== 'active' && status !== 'interrupted') continue;
    const caller = ctx.input && typeof ctx.input.session_id === 'string' && ctx.input.session_id ? ctx.input.session_id : null;
    // #1099: classify the TARGET run (hit.state) against this caller via the
    // composite session+worktree-binding predicate instead of raw session-id
    // equality — a sibling of this same session, bound to a DIFFERENT live
    // worktree than hit.state records, must take the foreign branch (warn +
    // allow) rather than the same-session deny. 'mine' and 'indeterminate'
    // both preserve today's fall-through-to-deny behavior.
    const ownershipVerdict = ctxLib.classifyOwnership({ sessionId: caller, cwd: ctx.cwd }, hit.state, { fsImpl, env: ctx.env });
    if (ownershipVerdict === 'foreign') {
      // Provably foreign-owned: allow + warn, event to the TARGET run's dir
      // (the wd-foreign-session precedent — enforcement-target, not
      // ownedRun). Collected, not returned — see the function header.
      // #1431 audit: `hit.runDir` is neither ctx.runDir's session-agnostic
      // newest-non-terminal GUESS nor ctx.ownedRun — it's the specific run
      // findRunByWorktreePath just proved is bound to `target`, an
      // unambiguous match, not an attribution guess. Not the #1431 hazard
      // (a guessed run absorbing a foreign event); left as-is.
      ctxLib.appendEvent(hit.runDir, 'wd-foreign-teardown', { path: target });
      teardownWarnings.push(
        `claude-tweaks: worktree ${target} is assigned to run ${path.basename(hit.runDir)}, recorded by a different session — ` +
        `allowing this teardown, but if that pipeline is still live its state will be orphaned. ` +
        `Prefer closing the run first: node "${pluginRoot(ctx.env)}/bin/hooks.js" close-run --run "${hit.runDir}"`,
      );
      continue;
    }
    // Same session ('mine'), or identity/binding unprovable ('indeterminate') -> deny.
    // #2351: logged to THIS session's own run dir (never hit.runDir — that's
    // the unrelated TARGET run being torn down, bound to a different
    // worktree entirely; the friction being recorded belongs to the session
    // hitting this gate, not the run it's trying to tear down).
    // resolveDenialRunDir (context.js) never trusts a 'fallback' guess — see #2351/#2783.
    const { dir: denialRunDir, attribution: denialAttribution } = ctxLib.resolveDenialRunDir(ctx);
    ctxLib.appendEvent(denialRunDir, 'wd-deny', { path: target, assignedRun: path.basename(hit.runDir) }, denialAttribution);
    return denyResult(
      `claude-tweaks teardown gate: worktree ${target} is still assigned to non-terminal pipeline run ` +
      `${hit.runDir}. Tearing it down now skips the documented cleanup sequence (skills/wrap-up/cleanup-procedures.md ` +
      `Section C) and destroys the run's gitignored state. Finish via /claude-tweaks:wrap-up, or close the bookkeeping first: ` +
      `node "${pluginRoot(ctx.env)}/bin/hooks.js" close-run --run "${hit.runDir}", then retry.`,
    );
  }
  return {};
}

// Pipeline-shadow guard (#692): refuses to CREATE `.claude-tweaks/pipelines/`
// state inside a linked worktree at all — see _shared/pipeline-run-dir.md's
// Anchoring section, and `node bin/hooks.js resolve-run-dir`, the command that
// section now points callers at instead of composing $RUN_ROOT inline. Unlike
// checkWorktreeRequired below, this guard is UNCONDITIONAL: it does not check
// `worktree-always` policy, because run-dir anchoring is a plugin-architecture
// invariant every project gets, not something a project opts into.
//
// Flags only a NEW creation — the run-dir-level path (the first path segment
// under `.claude-tweaks/pipelines/`) does not already exist on disk. A run
// directory that already exists in a worktree is left alone: the guard stops
// the main-checkout/worktree split at the moment a shadow is created, and a
// write into an existing directory creates nothing new. Such a directory is
// normal — every run's tracked `work/{n}-spec.md` lives in one (the #959
// exception below) — and one that predates anchoring is the historical case.
//
// #959: also lets the one documented worktree-local exception through even
// when the run-id directory does NOT yet exist there — `work/{n}-spec.md`
// (or its multi-record `spec-{slug}/work/{n}-spec.md` form) is meant to be
// created and committed on the feature branch as the run's FIRST commit
// (materialize.md's "When this runs"), so requiring the run-dir to
// pre-exist made the sanctioned exception unreachable by any tool-mediated
// write. See WORK_SPEC_TAIL_RE above for exactly what this does and does
// not cover.
function shadowPipelineRunDir(targetPath, { fsImpl, env, entryInto } = {}) {
  ctxLib.assertEnvObject(env, 'shadowPipelineRunDir');
  if (typeof targetPath !== 'string' || !targetPath || !path.isAbsolute(targetPath)) return null;
  const resolved = path.resolve(targetPath);
  // realTarget follows an existing symlink chain the same way the policy.yml
  // exemption does; falls back to the literal resolved path when nothing
  // exists yet (a brand-new mkdir target has no leaf, sometimes not even a
  // parent, to realpath).
  const real = realTarget(resolved, { fsImpl }) || resolved;
  // #4303: a path that lies inside a pipelines dir names a `.claude-tweaks/pipelines` segment (in
  // any case), so one that names none is no shadow and needs no git spawn: base's readings of a
  // command whose walk lost its cwd (git-command.js's BASE_VIEW) add candidates, and most name none.
  if (!real.toLowerCase().includes((path.sep + PIPELINE_STATE_DIR).toLowerCase())) return null;
  const { repoRoot, isLinkedWorktree, indeterminate } = wtDetect.repoInfo(resolved, {}, { env });
  if (indeterminate || !repoRoot || !isLinkedWorktree) return null;
  // realTarget (above) now returns path-guard's case-canonical (.native) form,
  // so the root it is compared against is canonicalised the same way (#3495);
  // repoRoot is the JS form, which echoes casing on a case-insensitive volume.
  // Both operands resolve through the same fsImpl so they land on one filesystem.
  const pipelinesDir = path.join(canonicalRealpath(repoRoot, { fsImpl }) || repoRoot, PIPELINE_STATE_DIR);
  // #4452: a cp/mv/install/ln destination that IS an existing pipelines dir creates its entry (a run dir) there.
  if (entryInto && real === pipelinesDir) {
    try { return (fsImpl || fs).statSync(real).isDirectory() ? { worktreeRoot: repoRoot, runDirCandidate: real } : null; } catch { return null; }
  }
  if (!isPathContained(real, pipelinesDir)) return null;
  const relFromPipelines = path.relative(pipelinesDir, real);
  const relParts = relFromPipelines.split(path.sep);
  const runDirName = relParts[0];
  const tail = relParts.slice(1).join(path.sep);
  if (WORK_SPEC_TAIL_RE.test(tail)) return null;
  if (STANDALONE_AUDIT_RUN_RE.test(runDirName) && STANDALONE_AUDIT_TAIL_RE.test(tail)) return null;
  const runDirCandidate = path.join(pipelinesDir, runDirName);
  let exists = false;
  try { exists = (fsImpl || fs).statSync(runDirCandidate).isDirectory(); } catch { /* not there yet — a genuinely new shadow */ }
  if (exists) return null;
  return { worktreeRoot: repoRoot, runDirCandidate };
}

function checkPipelineShadowGuard(ctx, deps = {}) {
  const toolName = ctx.input && ctx.input.tool_name;
  const toolInput = ctx.input && ctx.input.tool_input;
  const candidates = [];
  const lostRels = [];
  const intoDirs = new Set();
  if (GATE_COVERAGE.tools.includes(toolName)) {
    const target = fileToolTargetPath(toolName, toolInput);
    if (target !== null) candidates.push(target);
  } else if (toolName === 'Bash' && toolInput && typeof toolInput.command === 'string') {
    const command = toolInput.command;
    // #6577: the session checkout's root anchors a collapse's trail seed (git-command.js), read only
    // when the walk collapses; an indeterminate or absent root gives no anchor.
    let anchor;
    const scanOpts = {
      checkoutRoot: () => {
        if (anchor === undefined) {
          const info = ctx.cwd ? wtDetect.repoInfo(ctx.cwd, {}, { env: ctx.env }) : null;
          anchor = info && !info.indeterminate && info.repoRoot ? info.repoRoot : null;
          // Spell the root as the walk spells its cwds: the first textual ancestor-or-self of ctx.cwd
          // whose real path is the root's, so a symlinked (even depth-changing) or differently-cased
          // cwd still lies under the anchor. Any failure or no match keeps the root as repoInfo
          // spelled it.
          try {
            const rootReal = anchor && canonicalRealpath(anchor, { fsImpl: deps.fsImpl });
            for (let dir = rootReal && path.resolve(ctx.cwd); dir; dir = path.dirname(dir) === dir ? null : path.dirname(dir)) {
              if (canonicalRealpath(dir, { fsImpl: deps.fsImpl }) === rootReal) { anchor = dir; break; }
            }
          } catch { /* keep repoInfo's spelling */ }
        }
        return anchor;
      },
    };
    for (const t of [...fileWriteTargets(command, ctx.cwd, scanOpts), ...mkdirTargets(command, ctx.cwd, scanOpts)]) {
      candidates.push(t.file);
      if (['copy', 'move', 'install', 'link'].includes(t.action)) intoDirs.add(t.file);
      if (t.lost) lostRels.push(t.rel);
    }
  }
  // #4303: a target resolved from a cwd the shell scanner lost has no known directory, so whether
  // it creates a run dir inside a linked worktree is unknowable: one whose text names a
  // `.claude-tweaks/pipelines` segment is denied outright. One that names none is not this
  // guard's concern.
  const lostShadow = lostRels.find(namesPipelinesSegment);
  if (lostShadow !== undefined) {
    const { dir: denialRunDir, attribution: denialAttribution } = ctxLib.resolveDenialRunDir(ctx);
    const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
    ctxLib.appendEvent(
      denialRunDir, 'wd-guard-refusal', { tool: toolName, path: lostShadow, reason: 'shadow-run-dir', lost: true, ...testTag }, denialAttribution,
    );
    return denyResult(
      `claude-tweaks: refusing ${lostShadow} — the command has changed directory more ways than the hook's ` +
      `shell scanner follows, so it cannot tell whether this relative path creates a NEW pipeline run directory ` +
      `inside a linked worktree. Run directories are anchored to the main checkout (_shared/pipeline-run-dir.md's ` +
      `Anchoring section); use the absolute path that resolves: ` +
      `node "${pluginRoot(ctx.env)}/bin/hooks.js" resolve-run-dir --create (see pipeline-run-dir.md for the full flag set).`,
    );
  }
  for (const candidate of candidates) {
    const shadow = shadowPipelineRunDir(candidate, { fsImpl: deps.fsImpl, env: ctx.env, entryInto: intoDirs.has(candidate) });
    if (!shadow) continue;
    // #2282: previously left no friction-event trace — mirrors
    // checkWorktreeRequired's own gate-denial breadcrumb below (same
    // ownedRun-first, stamp-a-new-one-if-absent posture; this guard fires
    // unconditionally, before any pipeline run necessarily exists for THIS
    // session, same as that one).
    const { dir: denialRunDir, attribution: denialAttribution } = ctxLib.resolveDenialRunDir(ctx);
    const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
    ctxLib.appendEvent(
      denialRunDir, 'wd-guard-refusal', { tool: toolName, path: candidate, reason: 'shadow-run-dir', ...testTag }, denialAttribution,
    );
    return denyResult(
      `claude-tweaks: refusing to create ${shadow.runDirCandidate} — a NEW pipeline run directory inside a ` +
      `linked worktree (${shadow.worktreeRoot}). Run directories are anchored to the main checkout ` +
      `(_shared/pipeline-run-dir.md's Anchoring section); creating one here would be a worktree-local shadow that ` +
      `a later \`git worktree remove\` can silently destroy ([IL-127]). Resolve the correct path instead: ` +
      `node "${pluginRoot(ctx.env)}/bin/hooks.js" resolve-run-dir --create (see pipeline-run-dir.md for the full flag set).`,
    );
  }
  return {};
}

// Review Console ask gate (#3712, IL-167). At an autonomy ceiling whose
// bookkeepingPermissions grant `consoleAutoResolve`, the Review Console
// resolves with zero AskUserQuestion calls (wrap-up/review-console.md's
// Auto-resolution short-circuit); a console question there is the #2734 stall.
// This denies it and points at `console-resolve.js --policy console-auto`.
// Fails open (returns {}) on: no provably owned run (none, 'fallback'
// attribution, an ad-hoc run dir, or a classifyOwnership verdict other than
// 'mine'), a missing/malformed tool_input.questions,
// no question headed exactly REVIEW_CONSOLE_HEADER, a ceiling-read throw, and a
// ceiling that does not grant consoleAutoResolve. Also open by design: a session
// whose cwd is the main checkout while the run's worktree is still live, or after
// the worktree was removed, resolves `ownedRun` to its ad-hoc twin (resolveRun's
// #2783 behavior) or classifies 'indeterminate', and so allows. REVIEW_CONSOLE_HEADER is
// pinned against the console prose by tests/review-console-header-conformance.test.js.
const REVIEW_CONSOLE_HEADER = 'Review Console';

// Same fold console-resolve.js's readPolicy() applies — both call effectiveCeiling,
// the shared fold (parity also pinned by a test): config.yml over policy.yml via
// resolvePolicyConfig, then effectiveCeiling (control mode composes there). Unlike
// that CLI, a git failure throws here instead of letting resolvePolicyConfig guess
// process.cwd() — the gate then fails open rather than reading some other
// checkout's policy.yml.
// `homeDir` (the context's) locates the factory file, as resolveRunPinnedIntegrationModel's does.
function readConsoleCeiling(runDir, cwd, { env, homeDir } = {}) {
  ctxLib.assertEnvObject(env, 'readConsoleCeiling');
  const top = runGit(['rev-parse', '--show-toplevel'], cwd, { env });
  if (top.failure) throw new Error(top.failure);
  const git = () => top.stdout;
  const readFile = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
  const { result } = resolvePolicyConfig({ git, readFile, runDir, keys: ['autonomy', 'control-mode'], env, homeDir });
  return effectiveCeiling({ autonomyEntry: result.autonomy, controlModeEntry: result['control-mode'] }).ceiling;
}

function checkReviewConsoleAskGate(ctx, deps = {}) {
  const input = ctx.input;
  if (!input || input.tool_name !== 'AskUserQuestion') return {};
  const questions = input.tool_input && input.tool_input.questions;
  if (!Array.isArray(questions)) return {};
  if (!questions.some((q) => q && typeof q === 'object' && q.header === REVIEW_CONSOLE_HEADER)) return {};
  const ownedRun = ctx.ownedRun;
  if (!ctxLib.isTrustedOwnedRun(ownedRun) || ctxLib.isAdHocRunDir(ownedRun.dir)) return {};
  // resolveRun keeps 'session' attribution for an 'indeterminate' verdict too;
  // a deny needs the run proven this caller's own.
  const sessionId = typeof input.session_id === 'string' ? input.session_id : null;
  const cwd = ctx.cwd;
  if (ctxLib.classifyOwnership({ sessionId, cwd }, ctxLib.readRunState(ownedRun.dir), { env: ctx.env }) !== 'mine') return {};
  let ceiling;
  try {
    ceiling = (deps.readConsoleCeiling || readConsoleCeiling)(ownedRun.dir, cwd, { env: ctx.env, homeDir: ctx.homeDir });
  } catch {
    return {};
  }
  if (!bookkeepingPermissions(ceiling).consoleAutoResolve) return {};
  const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
  ctxLib.appendEvent(ownedRun.dir, 'gate-denial', { tool: 'AskUserQuestion', gate: 'review-console-ask', ceiling, ...testTag }, ownedRun.attribution);
  // A manifest.yml marks a multi-spec parent run: its console is flow's, resolved
  // one console-resolve.js call per spec-{N}/ then the parent, not one call.
  const multiSpec = lstatType(path.join(ownedRun.dir, 'manifest.yml')).type === 'file';
  const consoleFile = multiSpec ? 'flow/multispec-review-console.md' : 'wrap-up/review-console.md';
  const cli = `node "${pluginRoot(ctx.env)}/bin/console-resolve.js"`;
  const how = multiSpec
    ? `run ${cli} --run "<dir>" --policy console-auto once per spec-{N}/ directory named in manifest.yml ` +
      `(<dir> = "${ownedRun.dir}/spec-{N}"), then once over the parent ("${ownedRun.dir}"), appending --dry-run to every call when this run is --dry-run`
    : `run ${cli} --run "${ownedRun.dir}" --policy console-auto (append --dry-run when this wrap-up runs --dry-run)`;
  return denyResult(
    `claude-tweaks: this run's autonomy ceiling is ${ceiling}, which grants consoleAutoResolve — the Review Console ` +
    `resolves with zero AskUserQuestion calls. Instead of asking, follow ${consoleFile}'s ` +
    `"Auto-resolution short-circuit (\`consoleAutoResolve\`)" section in full: ${how}, then execute every returned ` +
    `resolution and the merge half as that section directs; on a non-zero exit follow that section's non-zero-exit ` +
    `rules, except never by asking: on exit 5, a console already rendered on the PR awaiting a human follows ` +
    `_shared/console-on-pr.md's Headless conclusion (report pending-review with the PR URL, no question), and an ` +
    `unparseable console.json stops and reports the CLI's stderr — never ask a Review Console question.`,
  );
}

// git-stash worktree-hazard warn gate (#1967, widened #2065): the stash
// stack is repository-wide, shared by every linked worktree of the same main
// checkout — `git stash` and every explicit stack-mutating spelling of it
// (`stash push`, `stash push -u`/`-m ...`, the flag-first bare forms
// `stash -u`/`stash -m ...`, and the deprecated-but-live `stash save`) run
// from inside a linked worktree can push onto, or pop, an entry a SIBLING
// worktree's session created and still expects to find. The #1864 review
// call proved this by popping a sibling worktree's WIP stash while comparing
// test discrimination against a baseline; #2065 closed the gap where only
// the bare/`pop` spellings were covered — the exact hazard, reachable
// through the equally common explicit `stash push`/`-u`/`-m` forms. #4559
// added `drop` and `clear`, which destroy stack entries — a sibling
// worktree's in-flight WIP stash included — and `branch`, which drops the
// entry it applies (stash@{0} when bare), so all three warn like `pop`; and
// `store` and `import`, which write onto the stack like `push`. This is a
// WARN, never a deny: unlike E1/worktree-required, there is no provable "whose
// stash entry is this" signal to gate on — only a heads-up pointing at a
// non-mutating alternative. Subcommands that leave the stack untouched stay
// silent — `list`, `show`, `apply` (which changes the worktree, not the stack),
// `create` and `export` (/review relies on `git stash create`), and any
// unrecognized token — mirroring git-command.js's own
// PLUMBING_WRITE_SUBCOMMANDS comment on why `stash` was deliberately
// excluded from its one-level subcommand check: a second token has to be
// resolved to tell the mutating shape from a read-only one; `next.startsWith('-')`
// also lets a harmless `git stash --help` warn (narrowing it would mean
// enumerating stash's flag set — left as-is, an extra warning, never a
// miss). Needs no pipeline run state — this fires regardless of whether a
// run is active, same as the worktree-required gate below. Consumes the
// segments run() already resolved once via resolvedGitSegments — no
// forEachCommandSegment/resolveGitCommand call of its own (#2065's second
// half: the second full traversal this file used to pay on every Bash call).
function checkGitStashWarn(segments, warnings, env) {
  ctxLib.assertEnvObject(env, 'checkGitStashWarn');
  // Caller only ever passes a real array here when ctx.input.tool_name is
  // already 'Bash' (runInner's own `segments` derivation) — re-checked
  // defensively rather than trusted, since a future caller could pass this
  // through from a different tool_name branch.
  if (!Array.isArray(segments)) return;
  for (const { tokens: t, index, dir } of segments) {
    if (t[index] !== 'stash') continue;
    const next = t[index + 1];
    const mutatesStack = next === undefined || next === 'pop' || next === 'push'
      || next === 'save' || next === 'drop' || next === 'clear' || next === 'branch'
      || next === 'store' || next === 'import'
      || (typeof next === 'string' && next.startsWith('-'));
    if (!mutatesStack) continue;
    if (!dir) continue;
    const { isLinkedWorktree, indeterminate } = wtDetect.repoInfo(dir, {}, { env });
    if (indeterminate || !isLinkedWorktree) continue;
    warnings.push(
      'claude-tweaks: git stash is repository-wide, shared by every linked worktree of this '
      + "checkout — running it here can push onto, pop, or drop a SIBLING worktree's stash entry. "
      + 'Compare against a baseline without mutating the tree instead: `git show <rev>:<path>`, '
      + 'or set your own work aside with a temporary WIP commit (`git commit -m wip`, then apply '
      + 'it elsewhere by SHA — `git show <sha>` / `git cherry-pick <sha>`) rather than stash. '
      + 'Exception: putting back a stash entry that `stash-guard.js` reported lost, with the '
      + '`git stash store -m "<subject>" <sha>` command it printed, is the intended recovery.',
    );
  }
}

// #4548: warn-only heads-up for a Bash command that kills processes by image or name
// (`pkill`, `killall`, `taskkill /IM`, `Stop-Process -Name`, a `pgrep`-fed `kill`, also
// inside `sh -c`/`cmd /c`/`powershell -Command`). Unlike checkGitStashWarn's linked-worktree
// condition, the hazard is machine-wide — every sibling session and worktree shares the
// process table — so this is run- and location-independent: it needs no run state and no
// repo. It is reachable only because GUARDED_PROGRAM_WORDS.processKill feeds the bash
// prefilter, which matches those words case-insensitively (`TASKKILL`). The parser is
// git-command.js's processKillByName; a PID-scoped kill is never reported. Fail-open: any
// parser throw swallows to silence, never to a block.
function checkProcessKillWarn(command, cwd, warnings) {
  if (!command) return;
  try {
    if (processKillByName(command, cwd).length) {
      warnings.push(
        'claude-tweaks: killing a process by image or name (`taskkill /IM`, `pkill`, `killall`, '
        + '`Stop-Process -Name`, a `pgrep`-fed `kill`, also inside `sh -c`/`cmd /c`/`powershell -Command`) '
        + 'matches every process of that name on this machine — the process table is shared with every '
        + 'sibling session and worktree, so it can take down their dev servers and tooling. Kill only a '
        + 'PID you captured when you started the process, or the listener on a port you own '
        + '(`lsof -nP -iTCP:{port} -sTCP:LISTEN -t`, then `kill {pid}`; win32: `taskkill /PID {pid} /T /F`).',
      );
    }
  } catch (_) { /* best-effort heads-up: a parser failure is silence, never a block */ }
}

// worktree-required policy gate: unlike E1 below, this needs no pipeline run
// state at all — it fires on the first Edit/Write/NotebookEdit/commit of a
// session, before any skill has ever run, whenever the target repo has opted
// into `worktree-always: true` in its .claude-tweaks/policy.yml.
//
// `precomputedGitTargets` (Bash calls only) lets run() share the one
// gitTargets() parse of the command with its own later E1 loop instead of
// re-running git-command.js's quote-aware segment/token walk a second time
// over the same string.
// `indeterminateTargets` (optional, caller-supplied array) collects paths whose
// repo status could not be determined — see the branch below. An out-parameter
// rather than an extra return field so this function's return shape stays
// exactly `{}` | `{exit, json}`, leaving runInner's `if (gate.json) return gate`
// dispatch untouched.
// #3061: `checkWorktreeRequired` below only ever denies a target it can
// resolve from `gitTargets`/`fileWriteTargets` — both fail OPEN on anything
// they cannot parse (ambiguity resolves to allow, by design). A
// `powershell -Command "git push"` (or `-EncodedCommand ...`) run from the
// main checkout evades that entirely: the git call lives inside PowerShell's
// own literal (or base64) argument text, which git-command.js's parsers
// never read — the same deliberately-uncovered class as `sh -c`/`python -c`.
// This is the one narrow, deliberate exception to "ambiguity resolves to
// allow" in this file: -Command/-EncodedCommand is refused outright,
// content-agnostic, under the same worktree-always-and-not-isolated
// condition checkWorktreeRequired itself gates on — there is nothing useful
// a content-aware check could still allow here, since the whole point of
// -Command/-EncodedCommand is to hand this guard text it cannot read.
// `powershell -File <path>` alone (no -Command, no -EncodedCommand) carries
// no inline text and is not touched by this gate — a plain script-path
// invocation, the same not-opaque-text category `bash script.sh` already
// falls into by never matching any guarded word at all.
function checkPowershellOpaqueCommand(ctx) {
  if (!ctx.input || ctx.input.tool_name !== 'Bash') return {};
  const toolInput = ctx.input.tool_input;
  const command = toolInput && typeof toolInput.command === 'string' ? toolInput.command : null;
  if (!command) return {};
  if (!powershellOpaqueCommand(command, ctx.cwd)) return {};
  const cwd = ctx.cwd;
  if (!cwd || !wtDetect.findPolicyFile(cwd)) return {};
  const { repoRoot, isLinkedWorktree, indeterminate } = wtDetect.repoInfo(cwd, {}, { env: ctx.env });
  // Ambiguity resolves to allow HERE too — this exception is about the
  // command's own opaque text, not about tolerating an unresolvable repo
  // status (that would reintroduce exactly the never-break-a-session risk
  // the rest of this file avoids).
  if (indeterminate || !repoRoot) return {};
  if (!policy.isWorktreeAlwaysOn(repoRoot)) return {};
  if (isLinkedWorktree) return {};
  return denyResult(
    `claude-tweaks: this project requires an isolated worktree (policy: worktree-always in ` +
    `.claude-tweaks/policy.yml), and a \`powershell\`/\`pwsh\` call carrying -Command or ` +
    `-EncodedCommand hands this guard literal (or base64) script text it cannot read, so it ` +
    `cannot be shown not to run git from this non-isolated checkout (${repoRoot}). Set one up ` +
    `first: invoke /superpowers:using-git-worktrees, then follow \`_shared/worktree-setup.md\`'s ` +
    `post-creation catch-up before any other action, then retry inside the new worktree. A plain ` +
    `\`powershell -File <path>\` (no -Command, no -EncodedCommand) is not affected by this gate.`,
  );
}

function checkWorktreeRequired(ctx, precomputedGitTargets, indeterminateTargets = []) {
  const toolName = ctx.input && ctx.input.tool_name;
  const toolInput = ctx.input && ctx.input.tool_input;
  // Each entry is { path, exemptible, fileTool, action }. `exemptible` marks a
  // target that names a FILE being written, which is the only kind the
  // .claude-tweaks/pipelines/ exemption may apply to. A git commit/push target
  // is the command's working DIRECTORY, not a file — exempting those by prefix
  // would allow any commit merely ISSUED from inside .claude-tweaks/pipelines/,
  // which is precisely the isolation this gate enforces. `fileTool` is
  // narrower still: set ONLY for an Edit/Write/NotebookEdit target, never for a
  // Bash write shape (tee/cp/sed -i/…) — the .claude-tweaks/policy.yml
  // exemption is scoped to the three file tools by spec #537's Non-Goals (a
  // shell rewrite of an enforcement-relevant file stays gated), so it keys on
  // this flag, not on `exemptible`. `action` ('commit'/'push', only set for git
  // targets) is what lets the commit exemption below apply ONLY to a commit
  // target, never a push one. All three distinctions have to be carried from
  // where each target is resolved; none can be recovered later.
  let targetPaths = [];
  // The raw Bash command string, hoisted out of the branch below so the
  // per-target loop can reach it for the commit exemption's allowlist check
  // (isPolicyOnlyCommit needs the whole command, not just a resolved target).
  let bashCommand = null;

  // GATE_COVERAGE.tools decides WHETHER a tool is gated; only the input field
  // name varies per tool. Keep that list in sync with the Edit/Write/
  // NotebookEdit matchers in hooks/hooks.json — a new file-mutation tool must
  // be added to both or it silently bypasses this gate.
  if (GATE_COVERAGE.tools.includes(toolName)) {
    const target = fileToolTargetPath(toolName, toolInput);
    if (target !== null) targetPaths = [{ path: target, exemptible: true, fileTool: true }];
  } else if (toolName === 'Bash') {
    const command = toolInput && typeof toolInput.command === 'string' ? toolInput.command : null;
    if (command) {
      bashCommand = command;
      // Both commit AND push are covered by this policy (see the deny
      // message below and CLAUDE.md's Hooks section) — gitTargets already
      // detects both actions, so don't narrow to 'commit' only, or a bare
      // `git push` from a non-isolated checkout silently bypasses the gate.
      // Check EVERY target the command contains, not just the first — a
      // single compound Bash call can chain multiple independent
      // git/write targets (e.g. `git -C $A commit ... && git -C $B commit
      // ...`, or a git commit alongside a separate cp/mv/tee write), and
      // each one is checked on its own below: a violation later in the
      // chain must not be masked by an earlier, compliant target.
      const targets = precomputedGitTargets || gitTargets(command, ctx.cwd, walkOptions(ctx.cwd));
      const gitTargetPaths = targets
        .filter((t) => GATE_COVERAGE.gitActions.includes(t.action))
        .map((t) => ({ path: t.dir, exemptible: false, action: t.action, lost: t.lost }));
      // Non-git direct file writes (tee, cp, mv) — best-effort,
      // not exhaustive (see fileWriteTargets' own header comment).
      const writeTargetPaths = fileWriteTargets(command, ctx.cwd, walkOptions(ctx.cwd))
        .map((t) => ({ path: t.file, exemptible: true, lost: t.lost, rel: t.rel }));
      targetPaths = [...gitTargetPaths, ...writeTargetPaths];
    }
  }
  if (!targetPaths.length) return {};

  // #4303: whether the session's own repo has worktree-always on: the main checkout of its start
  // cwd (as walkOptions resolves it) has the policy on. Read once, for the first lost target; a
  // main checkout whose policy is off or absent needs no git spawn.
  let sessionPolicy = null;
  const sessionWorktreeAlways = () => {
    if (sessionPolicy === null) {
      const main = ctx.cwd ? wtDetect.mainCheckoutRoot(ctx.cwd) : null;
      if (!ctx.cwd || (main && !policy.isWorktreeAlwaysOn(main))) sessionPolicy = 'off';
      else {
        const info = wtDetect.repoInfo(ctx.cwd, {}, { env: ctx.env });
        const root = info.repoRoot ? (main || info.repoRoot) : null;
        if (info.indeterminate) sessionPolicy = 'indeterminate';
        else sessionPolicy = root && policy.isWorktreeAlwaysOn(root) ? 'on' : 'off';
      }
    }
    return sessionPolicy;
  };

  for (const { path: targetPath, exemptible, fileTool, action, lost, rel } of targetPaths) {
    // #4303: a relative write target, or a git command, resolved from a cwd the shell scanner lost
    // (past git-command.js's CWD_SET_CAP) lands in a directory the walk does not know: `targetPath`
    // is only a stand-in (the session's main checkout or its own cwd), so no exemption below can be
    // read off it. In a session whose own repo has worktree-always on, deny before any of them,
    // failing closed. In any other session (no repo, or the policy off or absent) the marker never
    // denies: base d9aa6b82d's own readings of the command (git-command.js's BASE_VIEW, reported
    // beside the lost targets as known ones; that walk keeps this branch's other scanner fixes, which
    // add targets base missed and drop ones it invented) are checked as ordinary targets, as base
    // checked them.
    // An indeterminate repo status allows, as below, so a load spike never freezes a run.
    if (lost) {
      const session = sessionWorktreeAlways();
      if (session === 'indeterminate') {
        indeterminateTargets.push(targetPath);
        continue;
      }
      if (session !== 'on') continue;
      const { dir: denialRunDir, attribution: denialAttribution } = ctxLib.resolveDenialRunDir(ctx);
      const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
      ctxLib.appendEvent(denialRunDir, 'gate-denial', { tool: toolName, path: rel || targetPath, gate: 'lost-cwd', ...testTag }, denialAttribution);
      return denyResult(
        `claude-tweaks: this command changes directory more ways than the hook's shell scanner follows, so it ` +
        `cannot tell where ${action ? `its git ${action}` : `its relative write to ${rel}`} lands, nor show that it ` +
        `stays out of a non-isolated checkout under a worktree-always policy (.claude-tweaks/policy.yml). Use ` +
        `absolute paths (\`git -C <absolute path>\` for git), or split the command into smaller ones.`,
      );
    }
    // Cheap fs-only pre-check: if no policy.yml exists anywhere in the
    // ancestor chain, there is definitely nothing to enforce for THIS
    // target — skip forking git entirely for the overwhelming majority of
    // projects that never opt into this policy. This is a fast-reject
    // filter ONLY: once it finds a policy file somewhere, the actual
    // enforcement check below still re-scopes to the target's own git repo
    // root, since a policy file belonging to an unrelated ANCESTOR
    // directory outside this repo's boundary must not leak into a nested
    // repo (e.g. a submodule) that never opted in itself.
    if (!wtDetect.findPolicyFile(targetPath)) continue;

    const { repoRoot, isLinkedWorktree, indeterminate } = wtDetect.repoInfo(targetPath, {}, { env: ctx.env });
    // TWO different conditions reach a null repoRoot, and they are not the same
    // fact (#134):
    //   indeterminate: false -> git ran and said "not a git repository". A real
    //     answer, and nothing to enforce: allow, silently, as before.
    //   indeterminate: true  -> git never answered (timed out under load, the
    //     fork was refused, git is missing, or realpath on its answer failed).
    //     We do not know whether this path is a repo, let alone whether it opted
    //     into the policy.
    // We still ALLOW the indeterminate case: CLAUDE.md's hooks contract is
    // "never break a session" and "ambiguity resolves to allow", and denying on
    // a transient load spike would freeze unattended runs. What changes is that
    // it is no longer SILENT — before, a load spike and a non-repo produced
    // byte-identical behavior, so an enforcement gap left no trace anywhere.
    if (indeterminate) {
      indeterminateTargets.push(targetPath);
      continue;
    }
    if (!repoRoot) continue; // git answered: not a git repo at all -> allow
    if (!policy.isWorktreeAlwaysOn(repoRoot)) continue;
    if (isLinkedWorktree) continue;
    // Placed here, immediately before the deny, so no earlier `continue` can
    // claim a path this was meant to exempt — the ordering defect [IL-83]
    // records. Only file-write targets are eligible; see `exemptible` above.
    if (exemptible && isPipelineBookkeeping(repoRoot, targetPath)) continue;
    // The second path exemption (#537): an Edit/Write/NotebookEdit write whose
    // fully-resolved real path IS the repo's own .claude-tweaks/policy.yml —
    // see isPolicyFile. Keyed on `fileTool`, NOT `exemptible`: a Bash write
    // shape (tee/cp/sed -i/…) targeting policy.yml is exemptible for the
    // pipelines/ prefix rule above but must stay gated here (spec #537
    // Non-Goals; review finding — a shell rewrite of the enforcement file).
    if (fileTool && isPolicyFile(repoRoot, targetPath)) continue;
    // The third path exemption (#1395): see isUntrackedOrIgnored's own header
    // comment for what it proves (and for why it checks ONLY git-ignored
    // status, not untracked status standalone). Keyed on `exemptible`, NOT
    // `fileTool` — unlike isPolicyFile just above, this must cover a Bash
    // write shape (cp/mv/tee/sed -i/…) targeting a gitignored path too, not
    // only Edit/Write/NotebookEdit. Leaves its own allow breadcrumb (distinct
    // from the deny breadcrumb below) so an operator can audit which writes
    // this exemption let through — the issue's explicit auditability ask,
    // since the two pre-existing path exemptions leave no breadcrumb at all.
    if (exemptible && isUntrackedOrIgnored(repoRoot, targetPath, { env: ctx.env })) {
      const ownedRun = ctx.ownedRun || {};
      const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
      ctxLib.appendEvent(
        ownedRun.dir, 'gate-exempt-gitignored', { tool: toolName, path: targetPath, ...testTag }, ownedRun.attribution,
      );
      continue;
    }
    // The commit exemption (#537): ONLY for a target this loop resolved from a
    // 'commit' action (never 'push' — see the field comment above), and only
    // when the allowlist-matched command's staged set is provably nothing but
    // policy.yml. `bashCommand` is the whole command string; `targetPath` here
    // is the command's working directory, not a file, so it plays no part in
    // this check beyond having produced `action === 'commit'`.
    if (action === 'commit' && isPolicyOnlyCommit(bashCommand, ctx.cwd, { env: ctx.env })) continue;
    // The delete-only push exemption (#658): ONLY for a target this loop
    // resolved from a 'push' action, and only when the ENTIRE command
    // matches the allowlist grammar above.
    if (action === 'push' && isDeleteOnlyPush(bashCommand)) continue;
    // The integration-branch fast-forward push exemption (#2542): ONLY for a
    // target this loop resolved from a 'push' action, and only when the
    // entire command matches the allowlist grammar above AND a live query
    // proves it a fast-forward of the canonical integration branch. Reuses
    // `ctx.cwd`, not `targetPath`, for the same reason `isPolicyOnlyCommit`
    // does just above: `targetPath` here is the command's working directory,
    // not a file.
    if (action === 'push' && isIntegrationBranchFastForwardPush(bashCommand, ctx.cwd, { env: ctx.env })) continue;

    // Breadcrumb for the residue sweep's judgment class (#185, Task 12) —
    // scoped to ctx.ownedRun, NEVER ctx.runDir: this gate fires before any
    // pipeline run necessarily exists for THIS session, so there is no
    // "run being enforced" the way E1's wd-deny below has. The only run this
    // may write to is the one the calling session itself owns (ctxLib.
    // resolveRun's session/env attribution) — writing to the unfiltered
    // newest-non-terminal ctx.runDir would risk stamping another session's
    // audit trail with this session's own denied write ([IL-96]). Ad-hoc work
    // with no owned run dir stamps one now (#2351's stampAdHocRunDirForDenial
    // — a denial is a safe, narrow trigger even in the main checkout, unlike
    // the periodic per-hook-call check that deliberately excludes it) so this
    // event has somewhere to land instead of appendEvent's null-runDir no-op
    // silently dropping it.
    const { dir: denialRunDir, attribution: denialAttribution } = ctxLib.resolveDenialRunDir(ctx);
    // #1337: the test suite exercises this exact deny path against synthetic
    // repos (tests/hooks-dispatcher.test.js's runHook sets CT_HOOKS_TEST_MODE
    // for every pre-tool-use invocation it spawns), and those denials landed
    // in whatever real run dir happened to be reachable from cwd — polluting
    // friction-events.js's aggregate gate-denial count with fixture noise the
    // reflect Friction Lens couldn't tell apart from a real operator denial.
    // Tag rather than skip the write: existing tests assert the event IS
    // written (this is the mechanism under test), so the write must stay —
    // only its downstream aggregation (friction-events.js's readEvents)
    // should exclude it.
    const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
    ctxLib.appendEvent(denialRunDir, 'gate-denial', { tool: toolName, path: targetPath, ...testTag }, denialAttribution);

    const retryGuidance = action === 'push'
      ? `If you're trying to delete a branch whose worktree is already gone, there is nothing to ` +
        `"retry inside a worktree" — use \`gh api -X DELETE repos/{owner}/{repo}/git/refs/heads/{branch}\` ` +
        `or \`gh pr merge --delete-branch\` instead. Otherwise, set one up first: invoke ` +
        `/superpowers:using-git-worktrees, then follow \`_shared/worktree-setup.md\`'s post-creation ` +
        `catch-up before any other action, then retry this push inside the new worktree.`
      : `Set one up first: invoke /superpowers:using-git-worktrees, then follow ` +
        `\`_shared/worktree-setup.md\`'s post-creation catch-up before any other action, ` +
        `then retry this edit inside the new worktree.`;
    return denyResult(
      // Derived from GATE_COVERAGE rather than spelled out, so widening
      // the gate can never leave this message describing the old reach
      // — the failure this whole binding exists to prevent (#70, #138).
      `claude-tweaks: this project requires an isolated worktree for ` +
      `${GATE_COVERAGE.tools.join('/')}, git ${GATE_COVERAGE.gitActions.join('/')}, Bash ` +
      `${GATE_COVERAGE.bashWriteShapes.join('/')} writes, and Bash ` +
      `${GATE_COVERAGE.bashRedirections.join('/')} redirects (not every possible Bash write shape — ` +
      `see _shared/policy-schema-coverage.md's worktree-always coverage block; exempt: ` +
      `${GATE_COVERAGE.exemptions.paths.join(', ')}, an allowlisted (${GATE_COVERAGE.exemptions.commit}) commit, ` +
      `an allowlisted (${GATE_COVERAGE.exemptions.push}) push, and a write target that is ` +
      `${GATE_COVERAGE.exemptions.target} in its own repo) ` +
      `(policy: worktree-always in .claude-tweaks/policy.yml). You're currently working in ` +
      `a non-isolated checkout (${repoRoot}). ${retryGuidance}`,
    );
  }
  return {};
}

// Materialize-commit sentinel for the bookkeeping-stamps gate below: a
// committed `{run-dir}/work/{n}-spec.md` (or its multi-record
// `{run-dir}/spec-{slug}/work/{n}-spec.md` form) on the current branch is the
// signal that build/SKILL.md Spec Step 1's materialize commit already landed —
// the exact precondition build/worktree-setup.md Step 4.5 (record-worktree)
// and Step 6 (PR-early lifecycle) are documented to precede.
//
// Scoped to THIS RUN's own identity, not to "any work/ directory ever
// committed anywhere" (whole-branch review C1+C2). The canonical write
// location is `{run-dir}/work/{n}-spec.md` where `{run-dir}` is
// `.claude-tweaks/pipelines/{run-id}` — in worktree mode, the worktree-local
// mirror of that same relative path (flow/materialize.md's "worktree-local
// path" note), which is why the pathspec is built relative to `worktreeRoot`.
// A repo-root-relative `work` pathspec could therefore never match at all in
// a correctly-anchored project (the gate would be permanently inert), while a
// naively-widened `*/work/*` would match ANY legacy top-level `work/*-spec.md`
// still reachable in history — this repo alone carries ~100 of them from
// before run-dir anchoring existed — arming the gate universally on every
// branch. Threading `runDir` through is what makes the sentinel answer the
// only question worth asking: did THIS run's materialize commit land.
//
// #1688's third resolution source — scoped to THIS range bound alone, never
// to the shared `resolveIntegrationBranch` `hasMaterializeCommit` calls
// below. That function is also the reaper's and run-integrity.js's only
// source of an integration-branch name, and `_shared/integration-branch.md`'s
// per-consumer table restricts both of them to policy.yml and
// origin/HEAD — deliberately excluding any local-branch guess, because a
// probe there once reaped a worktree holding genuinely unmerged work (the
// file's own Anti-Patterns entry). Widening the shared resolver would import
// that exact hazard into two consumers that can delete or misreport state on
// a wrong answer.
//
// This call site carries none of that risk: an unresolved bound here falls
// back to the pre-#1674 UNBOUNDED walk (see hasMaterializeCommit's own
// comment below), never to `false` — so a wrong or missing guess only ever
// widens an already-conservative range, exactly like the "unresolved"
// case it stands in for. That asymmetry is what makes a local probe safe
// here and unsafe there.
//
// `main`/`master` are the two conventional default-branch names; a repo
// using neither leaves this returning null, same as before #1688 — no new
// failure mode, per AC3.
// env stays optional here: hasMaterializeCommit, which outside callers reach without one, passes it on.
function resolveLocalDefaultBranchBound(repoRoot, { env } = {}) {
  for (const candidate of ['main', 'master']) {
    const { failure } = runGit(['show-ref', '--verify', '--quiet', `refs/heads/${candidate}`], repoRoot, { env });
    if (!failure) return candidate;
  }
  return null;
}

// A multi-spec run's per-spec skill invocations (including this gate's own
// caller, checkBookkeepingStampsGate) receive `$PIPELINE_RUN_DIR` =
// `{parent}/spec-{N}/`, NOT the parent directory (flow/multi-spec.md's env-var
// table) — the same per-spec shape #2571 found `checkPrBookkeepingPrecondition`
// blind to. `path.basename(runDir)` of that value is `spec-{N}`, which carries
// no ISO-timestamp prefix and is never itself a real top-level run id, so the
// single-record branch below would build a pathspec rooted at a nonexistent
// `.../spec-{N}/work` sibling and never match the real committed path
// `{parent-run-id}/spec-{N}/work/{N}-spec.md`. Detect this shape here — a
// bare `spec-{digits}` basename whose PARENT directory basename *does* look
// like a canonical run id (RUN_ID_RE) — and resolve the pathspec against the
// PARENT's run id, scoped to this one spec's own nested `work/` (never the
// `spec-*` wildcard the parent-dir branch below uses, since a per-spec caller
// only ever cares about its own materialize commit, not a sibling spec's).
// Returns null for every other shape (a real top-level run dir, an unrelated
// directory, or a `spec-{N}` dir with no run-id-shaped parent) so the caller
// falls through to the existing single-record/parent-dir pathspec unchanged.
// #3974: the pathspecs come from run-header.js and cover the spec's live and
// archived header locations.
const PER_SPEC_SUBDIR_RE = /^spec-\d+$/;
function perSpecPathspec(runDir, runId) {
  if (!PER_SPEC_SUBDIR_RE.test(runId)) return null;
  const parentId = path.basename(path.dirname(runDir));
  if (!ctxLib.RUN_ID_RE.test(parentId)) return null;
  return ['--', ...headerPathspecs(parentId, { specDir: runId })];
}

// Read-only, best-effort: any git failure (no commits yet, git unavailable)
// and an unusable runDir both resolve to false — ambiguity never triggers the
// gate, same posture as every other check in this file.
// `env` stays optional here, unlike the asserting event-path helpers:
// pr-bookkeeping/precondition.js calls this as a CLI without one, so it falls
// back to the inherited environment there.
function hasMaterializeCommit(worktreeRoot, runDir, { env } = {}) {
  if (typeof runDir !== 'string' || !runDir) return false;
  const runId = path.basename(runDir);
  if (!runId || runId === '.' || runId === '..') return false;
  const perSpec = perSpecPathspec(runDir, runId);
  // #3974: run-header.js's headerPathspecs builds the forward-slash pathspecs
  // (git's on every platform) for the header's live location and its archived
  // one, where wrap-up moves it. Only the pathspec list grows: the range bound
  // below is unchanged, so an archived header inherited from the integration
  // branch can no more arm the gate than an inherited live one can.
  // 'spec-*/work' (no trailing wildcard) does NOT match, empirically —
  // re-verified against a scratch repo with commits at both canonical shapes
  // after the run-id segment became a literal: git's default (non-glob-magic)
  // pathspec wildcard support only applies to the FINAL path component of a
  // pattern, so a wildcard directory component followed by a literal tail
  // never matches. 'spec-*/work/*' keeps the wildcard trailing so the
  // multi-record form ({run-dir}/spec-{slug}/work/{n}-spec.md) is reached.
  // Range-bound to this worktree's own commits (#1674). The unbounded walk
  // this replaces matched the run-id pathspec anywhere in HEAD's reachable
  // history — so once a run's materialize commit shipped and merged into the
  // integration branch, it became part of every LATER worktree's inherited
  // history and armed this gate against runs that had never materialized
  // anything of their own. `{integration}..HEAD` is "reachable from HEAD but
  // not from integration": exactly the commits unique to this worktree.
  //
  // When the integration branch can't be resolved, fall back to the
  // pre-#1674 UNBOUNDED walk rather than returning false.
  //
  // #1674's acceptance criteria asked for `false` here, reasoning that
  // "fail open" means "never a false denial". That reasoning does not hold
  // in this function: `false` means *the gate is not armed*, and this gate
  // is a protection (IL-131 — a build agent skipping mandatory bookkeeping),
  // not an alarm. Returning `false` would disable it outright for every repo
  // with no resolvable integration branch — which is every no-remote /
  // `local-merge` project, a permanently supported configuration
  // (`_shared/integration-model.md`). That trades a rare, self-correcting
  // false deny for the total loss of the guard in a whole project class.
  // Twenty pre-existing gate tests going red on the `false` version is the
  // measured evidence: they are ordinary repos with no `origin`.
  //
  // The fallback is strictly non-regressive — an unbounded walk is exactly the
  // behavior that shipped before #1674 — but it is NOT harmless, and an earlier
  // version of this comment overclaimed that it was. It said the #1674 false
  // positive "cannot arise where no integration branch exists". That is wrong,
  // and this record's own review caught it by reproduction: a no-remote
  // `local-merge` repo still has a real local integration branch (`main`) that
  // materialize commits merge into — it is merely not *resolvable* here, since
  // `resolveIntegrationBranch` needs either an `integration-branch:` policy key
  // (normally unset; `policy-schema.js` documents it as needed only when the
  // active branch is not the default) or an `origin/HEAD` (absent with no
  // remote). Unresolvable is not the same as nonexistent, so on this path the
  // pre-#1674 false positive genuinely persists.
  //
  // #1688 closed the no-remote gap described above: when the shared resolver
  // comes up empty, resolveLocalDefaultBranchBound (above) probes for a local
  // `main`/`master` — scoped to this call only, per that function's own
  // comment on why the shared resolver itself must not widen this way.
  //
  // Known limitation on the bounded path: a policy-configured or probed LOCAL
  // branch name can lag origin/{integration}. Usually that only widens the
  // range (the conservative false-deny direction) — but when HEAD has already
  // merged origin/{integration} in, as `_shared/worktree-setup.md`'s
  // post-creation catch-up does routinely, the lagging local ref can leave
  // those merged-in commits inside the range and reproduce the very
  // inherited-history arm this bound exists to stop. #1688 also fixed this
  // for the policy-configured case: `resolveIntegrationBranch` now upgrades a
  // resolved local name to its already-on-disk `origin/{name}` remote-tracking
  // ref when one exists (no fetch — see `preferRemoteTrackingRef` in
  // worktree-reap.js). The probed `main`/`master` fallback just below gets the
  // same upgrade for the same reason.
  const paths = perSpec || ['--', ...headerPathspecs(runId)];
  const bound = resolveIntegrationBranch(worktreeRoot, undefined, { env }) || resolveLocalDefaultBranchBound(worktreeRoot, { env });
  const integration = bound ? preferRemoteTrackingRef(worktreeRoot, bound, { env }) : null;
  // Two distinct ways the bound can be unusable, and both must fall back the
  // same way. `null` is the obvious one. The other: `policy.readIntegrationBranch`
  // returns the raw `integration-branch:` string with no ref-existence check (it
  // only rejects whitespace), so a stale, renamed, or mistyped key yields a
  // TRUTHY name for which `git log {bogus}..HEAD` exits 128 (`fatal: bad
  // revision` — measured). Collapsing that into the blanket `if (failure) return
  // false` below would disarm IL-131 on a config typo: the same silent loss of
  // protection this comment rejects, reached by a different route.
  let res = integration
    ? runGit(['log', '--oneline', '-1', `${integration}..HEAD`, ...paths], worktreeRoot, { env })
    : null;
  if (!res || res.failure) res = runGit(['log', '--oneline', '-1', ...paths], worktreeRoot, { env });
  if (res.failure) return false;
  return Boolean(res.stdout && res.stdout.trim());
}

// Graceful-degrade exemption for the PR-stamp check below: pr-early-run-lifecycle.md
// mandates a "PR-early run lifecycle: ... FAILED" decisions.md log line whenever the
// push or `gh pr create` genuinely fails (Steps 2 and 3). A run that logged this
// legitimately has no PR to record and must not be denied for it — read-only,
// best-effort: a missing or unreadable decisions.md resolves to false (no exemption
// found), never throws.
function hasLoggedPrDegrade(runDir) {
  try {
    const body = fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8');
    return /PR-early run lifecycle:.*FAILED/i.test(body);
  } catch {
    return false;
  }
}

// #1800: closes the #989 exemption's chicken-and-egg gap — that exemption
// (hasNoUpstreamYet below) let ANY first publish push through unconditionally,
// with no check that pr-early-run-lifecycle.md's Step 1 (the `gh pr list
// --head {branch} --state all` reuse/reopen check) actually ran first. #903's
// stale-PR collision fell through exactly this hole: Step 1 was skipped, the
// exemption let the push through anyway, and it collided with a leftover PR
// Step 1 would have found and reused/reopened. Step 1 always logs one of
// three outcome lines before Step 2's push (no-match / reuse-open / reopen —
// pr-early-run-lifecycle.md's Step 1; since #3012 a paraphrase of one of them
// counts too, see below) — this reads decisions.md for any of
// them, scoped to THIS branch so a Step 1 line from a *previous* attempt
// (decisions.md is reused across retries on the same branch name) can't
// satisfy a fresh attempt's precondition. Read-only, best-effort: a missing
// or unreadable decisions.md resolves to false (no Step 1 line found), never
// throws — same posture as hasLoggedPrDegrade above. Deliberately collapses
// "no decisions.md at all" and "decisions.md exists but carries no matching
// line" into the same false/deny (`.claude/skills/parse-signal-discipline`'s
// couldn't-parse-vs-doesn't-apply distinction, not made here) — safe because
// the collapse direction is conservative: either case denies and points at
// Step 1's own check, never silently skips it, so an unrecognized line shape
// costs one extra remediation step rather than a missed gate.
//
// Review finding (#1800): the right-hand anchor after `${b}` must NOT be a
// plain `\b` — `\b` only asserts a word/non-word transition, and `-` and `/`
// (both valid git branch-name characters) are non-word themselves, so `\b`
// fires immediately after a branch name that is a strict PREFIX of a
// different, longer branch logged earlier in the same run's decisions.md
// (e.g. `1800` spuriously matching inside a logged `1800-retry` line). That
// defeats the exact "keep it attempt-specific" guarantee this function's own
// header comment states. `.` is ALSO a valid branch-name character, but it
// doubles as the reuse-open/reopen lines' own literal terminator immediately
// after `{branch}` — a generic "reject any branch-name-continuation char"
// lookahead can't use a single right-hand anchor for all three shapes
// without that ambiguity. Anchor each alternative to its own exact,
// hand-verified terminator instead (`pr-early-run-lifecycle.md` Step 1's
// three logged line shapes), so the match can only ever end the branch
// mention at the real delimiter each shape actually uses.
//
// #3012: the three exact shapes above are no longer the only accepted Step 1
// outcome. A model that logs Step 1 in its own words (e.g. "no existing PR found
// for `{branch}`, creating") still recorded the outcome, so
// hasPrEarlyStep1LineFor also accepts one AUTO line that names the branch as a
// whole token and states the outcome before its Reversibility suffix. FAILED
// lines never count, and the exact shapes still match first, so every line this
// accepted before is still accepted.
const STEP1_OUTCOME_RE = /\bno\s+(?:(?:existing|open|prior|matching|draft)\s+)*PRs?\s+(?:found|exists?|existed|for|on)\b|\bfound\s+no\s+(?:(?:existing|open|prior|matching|draft)\s+)*PRs?\b|\breus(?:e|ed|ing)\b|\breopen(?:ed|ing)?\b/i;
const STEP1_AUTO_LINE_RE = /^\s*-\s+AUTO\b/;
const STEP1_PR_EARLY_RE = /\bPR[- ]early\b/i;
const STEP1_FAILED_RE = /\bFAILED\b/;
const STEP1_REVERSIBILITY_RE = /\sReversibility:/;

function hasLoggedPrEarlyStep1(runDir, branch) {
  try {
    const body = fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8');
    return hasPrEarlyStep1LineFor(body, branch);
  } catch {
    return false;
  }
}

// The dirs whose decisions.md may carry this run's PR-early lines: `runDir`,
// plus its parent when `runDir` is a `spec-*` dir whose parent is run-id-shaped
// (RUN_ID_RE). The parent is whatever readRunStateWithParent({ requireRunIdParent:
// true }) -- the rule lib/pr-bookkeeping/precondition.js uses -- reports as
// `parentRunDir`, so that one function owns the rule; its read is stubbed out
// because only the directory matters here. pr-early-open.js refuses a `spec-`
// --run, so in a multi-spec run the Step 1 and FAILED lines land on the parent.
// A non-string or empty `runDir` is returned as is, so the reads keep their
// missing-file -> false posture.
function prEvidenceDirs(runDir) {
  if (typeof runDir !== 'string' || !runDir) return [runDir];
  const { parentRunDir } = ctxLib.readRunStateWithParent(path.resolve(runDir), { read: () => null, requireRunIdParent: true });
  return parentRunDir ? [runDir, parentRunDir] : [runDir];
}

// Whether a pr-first push may go ahead with no recorded PR ([IL-131]) -- the one
// rule checkBookkeepingStampsGate's PR-stamp branch and lib/phase-exit/phase-exit.js's
// prPushReleased both call (#4344). In order: a closed run; any truthy `pr` stamp;
// a model other than pr-first; a first publish (`hasNoUpstream`), released only by
// this branch's Step 1 line (#989/#1800) -- never by prExempt or a FAILED line,
// since the gate's record-pr deny text tells agents to hand-log a FAILED line, so
// a memoized prExempt can precede a first publish that never ran Step 1 (#903);
// then prExempt; then a logged `PR-early run lifecycle: ... FAILED` line. Only
// reads decisions.md (through prEvidenceDirs); a null `runState` reads as `{}`.
function prStampReleased({ runState, runDir, branch, model, hasNoUpstream }) {
  const state = runState || {};
  if (state.status === 'clean') return true;
  if (state.pr) return true;
  if (model !== 'pr-first') return true;
  const dirs = prEvidenceDirs(runDir);
  if (hasNoUpstream) return Boolean(branch) && dirs.some((d) => hasLoggedPrEarlyStep1(d, branch));
  if (state.prExempt) return true;
  return dirs.some((d) => hasLoggedPrDegrade(d));
}

// #3012: pure form of hasLoggedPrEarlyStep1's check over a decisions.md body.
// True when the exact three-shape regex matches, or when a single AUTO line
// (no FAILED) mentions PR-early, states a Step 1 outcome before its Reversibility
// suffix, and carries `branch` as a whole token: bounded by start/whitespace/
// quote/backtick/paren on the left and end/whitespace/punctuation on the right.
// The branch's right-hand bound excludes `-`, `+` and word characters, so a
// longer branch sharing the prefix never satisfies it.
function hasPrEarlyStep1LineFor(body, branch) {
  const text = String(body || '');
  const b = escapeRegExp(branch);
  const exact = new RegExp(
    `PR-early run lifecycle: (?:no existing PR for ${b};`
      + `|reusing open PR #\\d+ for ${b}\\.`
      + `|reopened PR #\\d+ for ${b} \\(retry\\))`,
    'i',
  );
  if (exact.test(text)) return true;
  const token = new RegExp(`(?:^|[\\s\`'"(])${b}(?=$|[\\s;,\`'")]|\\.(?:\\s|$))`);
  return text.split(/\r?\n/).some((line) => {
    if (!STEP1_AUTO_LINE_RE.test(line) || !STEP1_PR_EARLY_RE.test(line) || STEP1_FAILED_RE.test(line)) return false;
    const cut = line.search(STEP1_REVERSIBILITY_RE);
    const head = cut === -1 ? line : line.slice(0, cut);
    return STEP1_OUTCOME_RE.test(head) && token.test(head);
  });
}

function listSubdirNames(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch { return []; }
}

// #2526: this run's own materialized record numbers, read straight off the
// live worktree filesystem (work/{n}-spec.md, or its multi-record
// spec-{slug}/work/{n}-spec.md form — the same two shapes
// hasMaterializeCommit's own pathspec covers) rather than git history: what
// the claim-stamp branch below needs is "which numbers must have a claim
// logged", a question about the current tree, not "did a commit land" (that
// is hasMaterializeCommit's own, already-passed precondition by the time
// this runs). Read-only, best-effort — any fs error (unreadable directory, a
// race with a concurrent write) resolves to an empty array, never a throw;
// ambiguity never triggers a deny for a record this check couldn't even name.
//
// #3974: run-header.js's listHeaderDirs names the header dirs at the run's live
// location and then its archived one. The set merges the two by record, so a
// record whose header sits at both (a stale live copy, a mid-move state) counts
// once. Only real directories are walked into, as before: a `spec-*` symlink or
// file is skipped.
function getMaterializedRecordNumbers(worktreeRoot, runDir) {
  const numbers = new Set();
  const runId = path.basename(runDir);
  if (!runId || runId === '.' || runId === '..') return [];
  const base = path.join(worktreeRoot, PIPELINE_STATE_DIR, runId);
  const specFileRe = /^(\d+)-spec\.md$/;
  for (const { dir } of listHeaderDirs([base], { readdir: listSubdirNames })) {
    let entries;
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const entry of entries) {
      const m = specFileRe.exec(entry);
      if (m) numbers.add(Number(m[1]));
    }
  }
  return [...numbers];
}

// #2526: mirrors hasLoggedPrDegrade's exact shape above — read-only,
// best-effort, a missing/unreadable decisions.md resolves to false (not
// logged), never a throw. The trailing word boundary keeps "#7" from
// false-matching a longer number sharing the same prefix ("claimed #700").
//
// #2636: `flow/claim-targets.md`'s "Log the claim (mandatory, #2492)"
// section documents one `Step 2.8: claimed #{n}` line per target, but a real
// multi-record run's own Step 2.8 log line is a single batch summary
// instead — `Step 2.8: Claimed all {N} targets under run {run-id} ...` —
// with no per-number "claimed #{n}" substring at all (confirmed against
// `2026-09-20T002426-record-1235`'s actual `decisions.md`). The single-target
// form is checked first since it names the exact number; the batch form is
// checked as a fallback, and — once present at all — covers EVERY record
// number in the run, never just the one `n` happens to be: `claim-targets.js`'s
// own group-claim contract is all-or-abort (`_shared/issue-claims.md`'s
// "Claim every named target, all-or-abort"), so a single exit-0 call either
// claims every named target together or the run never reaches this log line
// at all — there is no partial-batch state for this line to misrepresent.
//
// #3012: a model-worded claim line ("claimed issue #827 for this run") also
// satisfies this — hasClaimLogFor's paraphrase fallback, see
// bin/lib/log-decision/claim-log.js's paraphrasedClaimNumbers.
function hasLoggedClaim(runDir, n) {
  try {
    return hasClaimLogFor(fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8'), n);
  } catch {
    return false;
  }
}

// The branch a push target's `dir` is currently on — used only to scope
// hasLoggedPrEarlyStep1's decisions.md read to THIS attempt's branch name.
// Ambiguity (detached HEAD, spawn failure) resolves to null, never throws;
// the #1800 exemption check below treats a null branch as NOT exempt (fail
// closed), matching this file's stated posture for the #989 exemption's own
// ambiguous cases (see hasNoUpstreamYet's comment above).
function currentBranchName(dir, { env } = {}) {
  ctxLib.assertEnvObject(env, 'currentBranchName');
  const res = runGit(['symbolic-ref', '--short', 'HEAD'], dir, { env });
  if (res.failure || !res.stdout) return null;
  return res.stdout.trim() || null;
}

// Chicken-and-egg escape hatch for the PR-stamp branch below (#989): a push
// that is establishing `dir`'s current branch on `origin` for the very first
// time (no upstream tracking ref configured yet) IS pr-early-run-lifecycle.md
// Step 2 itself — the one action a PR stamp cannot exist without. Without
// this, the PR-stamp deny fires on that very push (worktree stamp already
// landed, pr not yet recorded), making Step 6 structurally impossible: no run
// could ever produce the PR this gate demands. Ambiguous outcomes (timeout, no
// git, spawn failure) resolve to false — NOT exempt, the opposite of this
// file's usual "ambiguity resolves to allow" posture — because here ambiguity
// would silently widen a narrow, one-shot exemption into an unbounded one
// instead of merely allowing a single already-in-flight write through.
//
// #1860: `@{u}` failing with a git-error exit is NOT the only "never pushed"
// signal — it is also the state of a worktree branch created via
// `git worktree add -b {branch} {path} origin/{default}` (what
// `worktree.baseRef: fresh`, this plugin's own default, always does): git's
// `branch.autoSetupMerge` default inherits the branch-off point's tracking ref
// (`origin/{default}`) onto the new branch immediately, before it has ever
// been pushed under its own name. `@{u}` therefore resolves successfully —
// but to a DIFFERENT ref than this branch's own eventual remote — so the old
// git-error-only check misclassified every such worktree as "already tracked"
// and denied its first publish push. Comparing the resolved ref's name
// against `origin/{this-branch}` distinguishes the two: a match means a real
// prior push already established this branch's own remote tracking; anything
// else (a resolvable ref that isn't this branch's own, or resolution failing)
// means it has not. The branch-name lookup shares the same ambiguity posture
// as the upstream lookup above — a failure there is NOT exempt either.
// A single `git rev-parse` call resolving both revs, rather than two separate
// spawns — this is the common-case (already-tracked branch) hot path for
// every push, so it's worth one process instead of two. Safe to combine:
// empirically, when `@{u}` fails to resolve, git aborts before printing
// anything for EITHER arg (exit non-zero, empty stdout) — the exact shape
// the GIT_ERROR branch below already expects, and the one case that never
// needed the branch name anyway. When both resolve, git prints one line per
// arg in the given order (upstream, then HEAD).
function hasNoUpstreamYet(dir, { env } = {}) {
  const combined = runGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}', 'HEAD'], dir, { env });
  if (combined.failure === FAILURE.GIT_ERROR) return true;
  if (combined.failure) return false;
  const [upstream, branch] = combined.stdout.split('\n');
  return upstream !== `origin/${branch}`;
}

// Freshness of a run-scoped forge degrade memo (#4830): `at` is the epoch-ms stamp
// the memo was written at, `now` the current epoch ms, `ttlMs` the window
// (FORGE_DEGRADE_MEMO_TTL_MS at the call site). Fresh only for a finite stamp no
// later than `now` and strictly younger than the TTL; absent, non-numeric, NaN,
// Infinity, or a future stamp (a clock step) is stale.
function isFreshForgeDegradeMemo(at, now, ttlMs) {
  const age = now - at;
  return Number.isFinite(at) && age >= 0 && age < ttlMs;
}

// The PRODUCTION integration-model read for the PR-stamp branch below.
// `_shared/integration-model.md`'s contract (and its "Re-detecting mid-run
// instead of reading the run's pin" anti-pattern) is that a run resolves the
// value ONCE at run start and every later read inside that run passes `--run`
// and gets the pin. The bare `resolveIntegrationModel(repoRoot)` this gate
// used to call reads policy.yml only (`runConfigRaw: null` internally), so a
// transient `gh` failure mid-run could flip the gate's own answer, and a run
// pinned `local-merge` in a repo whose bare forge detection says `pr-first`
// was denied for a PR it will legitimately never have (whole-branch review I3).
//
// Same overlay pathway bin/resolve-policy.js's own CLI uses — policy-schema's
// resolvePolicyConfig (policy.yml + {runDir}/config.yml) — with fresh forge
// detection kept ONLY as the fallback for a run that genuinely has not pinned
// anything yet, exactly mirroring that CLI's own integration-model branch.
// `readFile` is the small adapter that function's contract expects (returns
// null on any read failure). `git` is a no-spawn stub rather than a real
// adapter: resolvePolicyConfig calls it exactly once, with
// ['rev-parse', '--show-toplevel'], purely to learn the repo root it already
// received as `mainRoot` here (wtDetect.mainCheckoutRoot's fs-only result) —
// shelling out to re-derive a value the caller already has would undercut
// the spawn budget I5 exists to protect.
//
// This call site never passes detectIntegrationModel's mcpReachable override
// (see that function's own comment in policy-schema.js) — a lifecycle hook
// runs with no agent turn active, so there is no MCP call this gate could
// ever source a reachability signal from. This is a permanent, structural
// gap, not an oversight (docs/incident-log.md IL-63).
//
// `opts.timeoutMs` / `opts.onDegrade` (#4578) are forwarded to
// detectIntegrationModel, each only when set (an absent opt adds no key), and
// only the fresh-detection fallback uses them: a pin returns first and never
// calls `onDegrade`. With the #4830 memo opted in (below), `onDegrade` is
// instead always wrapped, so the memo can see the degrade, and is also called
// on a memo hit with no detection at all. This gate passes `timeoutMs: HOOK_FORGE_PROBE_TIMEOUT_MS`
// rather than inheriting `gh-timeout-ms` (up to 60 s, retried once = 120 s)
// because it runs inside a PreToolUse lifecycle hook (its hooks.json
// registration carries a 360 s timeout, sized for the gh read gate's and the
// machine lane's holds, #6859) and must keep docs/hooks.md's
// never-break-a-session invariant. 5000 ms per attempt gives a 15 s worst case
// (git 5 s + two 5 s attempts, record #4578 Decision Q2).
// `check-pr-bookkeeping.js` (via pr-bookkeeping/precondition.js) runs as a CLI,
// not a hook, passes no `timeoutMs`, and so follows the ladder.
//
// `opts.degradeMemoTtlMs` (#4830) is an opt-in run-scoped degrade memo, and only
// this gate opts in (precondition.js passes `{ onDegrade }` alone and gets
// today's behavior, byte for byte). Without it, a hung `gh` costs the full ~15 s
// forge probe on every hooked call. With a positive-integer TTL and a non-empty
// `runDir`, a degraded detection stamps `forgeDegradedAt` into run-state.json and
// a call inside the TTL returns 'local-merge' without spawning `gh` or `git`. A
// memo hit is still reported through `onDegrade` — as `{ memoized: true,
// degradedAt }`, deliberately with no `reason` key so nothing mistakes it for a
// FORGE_DEGRADE_REASON code — so the gate's Q5 rule still withholds `prExempt`.
// The memo expires after the TTL and is cleared by the next clean detection. It
// is read only after the pin check, so an explicit pin always wins. `opts.now`
// (default Date.now) is a test seam.
//
// Concurrency: no compare-and-set. A degraded detection that began before a
// concurrent clean one still writes `forgeDegradedAt: now()` after its probe,
// which can re-arm a just-cleared memo; a recovered forge then goes unnoticed
// for at most one more TTL — accepted, inside "recovery is noticed within one
// TTL".
function resolveRunPinnedIntegrationModel(mainRoot, runDir, opts = {}) {
  const git = () => mainRoot;
  const readFile = (p) => {
    try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
  };
  const { root, result } = resolvePolicyConfig({ git, readFile, runDir, keys: ['integration-model'], env: opts.env, homeDir: opts.homeDir });
  const entry = result['integration-model'];
  // 'run-config', 'policy' or 'factory' (#6006) — each is an explicit pin and wins outright.
  // 'default' (absent, or set-but-invalid) falls through to detection, the
  // same posture resolveIntegrationModel itself documents.
  if (entry && entry.source !== 'default') return entry.value;
  const detectOpts = {};
  if (opts.timeoutMs !== undefined) detectOpts.timeoutMs = opts.timeoutMs;
  if (opts.onDegrade !== undefined) detectOpts.onDegrade = opts.onDegrade;
  if (opts.env !== undefined) detectOpts.env = opts.env;
  if (opts.homeDir !== undefined) detectOpts.homeDir = opts.homeDir;
  const ttl = opts.degradeMemoTtlMs;
  if (!(Number.isInteger(ttl) && ttl > 0 && typeof runDir === 'string' && runDir !== '')) {
    return detectIntegrationModel(root, detectOpts);
  }
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const state = ctxLib.readRunState(runDir);
  const memoAt = state && state.forgeDegradedAt;
  if (isFreshForgeDegradeMemo(memoAt, now(), ttl)) {
    if (typeof opts.onDegrade === 'function') {
      try { opts.onDegrade({ memoized: true, degradedAt: memoAt }); } catch { /* a reporting callback never breaks the resolver */ }
    }
    return 'local-merge';
  }
  let degraded = false;
  detectOpts.onDegrade = (d) => {
    degraded = true;
    // detectIntegrationModel guards and swallows a throwing callback itself.
    if (typeof opts.onDegrade === 'function') opts.onDegrade(d);
  };
  const model = detectIntegrationModel(root, detectOpts);
  if (degraded) {
    ctxLib.writeRunState(runDir, { forgeDegradedAt: now() }, { env: opts.env });
  } else if (memoAt != null) {
    // Clear on a clean detection. The outer `memoAt != null` check keeps the
    // common no-memo path free of the run-state lock and write. The updater
    // re-checks under the lock and returns null when a concurrent call already
    // cleared it, which writeRunState treats as "write nothing, keep updatedAt".
    ctxLib.writeRunState(runDir, (s) => (s.forgeDegradedAt == null ? null : { forgeDegradedAt: null }), { env: opts.env });
  }
  return model;
}

// True only on a PROVABLE ownership mismatch: this run's run-state.json was
// recorded by a session other than the one making this call. Mirrors E1's own
// owner-vs-caller comparison in runInner below — `ctx.runDir` reaches this
// gate WITHOUT session-id filtering (bin/hooks.js dispatches
// `ctxLib.resolveRunDir(cwd, deps.env)` with no session id, deliberately,
// so E1 can enforce against the newest non-terminal run), which means the run
// this gate is about to name in a deny message may belong to a different,
// live sibling session. Identity missing on either side is not provable and
// is NOT foreign — it falls through to the deny, preserving prior behavior.
function isForeignSessionCall(ctx) {
  const owner = ctx.runState && typeof ctx.runState.sessionId === 'string' ? ctx.runState.sessionId : '';
  const caller = ctx.input && typeof ctx.input.session_id === 'string' ? ctx.input.session_id : '';
  return Boolean(owner && caller && owner !== caller);
}

// record-worktree-branch-only signal (#1259): on that branch ctx.runState.worktree
// is provably unset (checkBookkeepingStampsGate's own precondition for reaching
// it), and sessionId is stamped together with worktree by both record-worktree
// and post-tool-use.js's ad-hoc stamping — so ctx.runState.sessionId is almost
// always ALSO unset here, meaning isForeignSessionCall above can essentially
// never fire on this specific branch (owner is empty). ctx.ownedRun (bin/hooks.js's
// own session-scoped resolveRun call, resolved independently of this gate's
// session-agnostic ctx.runDir) supplies the signal that branch structurally
// cannot see: when the calling session already owns a DIFFERENT, already-recorded
// run than the one this gate is about to deny against, this run more plausibly
// belongs to a live sibling that hasn't stamped ownership yet than to the caller
// itself. Deliberately NOT folded into isForeignSessionCall — the PR-stamp branch
// keeps its existing, already-effective guard unchanged (see checkBookkeepingStampsGate).
//
// #2783 (final fix wave 2, G1): an ad-hoc `{ts}-adhoc-standalone` twin is a
// friction placeholder minted for nearly every session now, never "a distinct
// recorded run" — in every /flow run today ctx.ownedRun IS this session's own
// ad-hoc twin (minted at EnterWorktree) while ctx.runDir is the formal run
// (ad-hoc dirs are skipped by the session-agnostic fallback scan since the
// first fix wave), so `owned !== ctx.runDir` on essentially every covered
// call. Without this exclusion the IL-131 record-worktree deny would be
// downgraded to a warn on nearly every /flow run.
function hasDistinctOwnedRun(ctx) {
  const owned = ctx.ownedRun && typeof ctx.ownedRun.dir === 'string' ? ctx.ownedRun.dir : '';
  if (!owned || ctxLib.isAdHocRunDir(owned)) return false;
  return Boolean(ctx.runDir && owned !== ctx.runDir);
}

// Path exemptions for the bookkeeping-stamps gate, reusing the very helpers
// checkWorktreeRequired's own carve-outs use (whole-branch review I2). Two
// reasons this is load-bearing rather than cosmetic:
//   1. The PR-stamp deny message's own escape hatch is "log the mandatory
//      PR-early run lifecycle FAILED line to decisions.md" — and decisions.md
//      lives inside the run dir, so without this exemption an Edit/Write to it
//      is denied by the very gate it is meant to unblock. (It happens to work
//      today only because this codebase logs via bin/log-decision.js, a Bash
//      CLI call this gate's Bash branch does not cover — an accident, not a
//      contract.)
//   2. .claude-tweaks/policy.yml is the file a session edits to CONFIGURE
//      gating; keeping it writable here matches spec #537's own carve-out.
//   3. A gitignored scratch target (#2920) cannot land on the branch this
//      gate's stamps protect, so it is not this gate's business either — the
//      draft PR body itself is the motivating case: it must be writable
//      before the PR this gate otherwise demands exists.
// The target's OWN repo root is resolved per-target rather than assumed to be
// the worktree: run dirs are anchored to the MAIN checkout
// (_shared/pipeline-run-dir.md's Anchoring section), so decisions.md normally
// sits outside the worktree this gate is enforcing in. Anything unprovable
// (no target, indeterminate git, non-repo path) is simply not exempt and
// falls through — the same fail-closed posture isPipelineBookkeeping keeps.
function isStampsGateExemptTarget(ctx) {
  const toolName = ctx.input && ctx.input.tool_name;
  const targetPath = fileToolTargetPath(toolName, ctx.input && ctx.input.tool_input);
  if (!targetPath) return false;
  const { repoRoot, indeterminate } = wtDetect.repoInfo(targetPath, {}, { env: ctx.env });
  if (indeterminate || !repoRoot) return false;
  if (isPipelineBookkeeping(repoRoot, targetPath) || isPolicyFile(repoRoot, targetPath)) return true;
  // The third exemption (#2920): a target that isUntrackedOrIgnored (#1395,
  // above) proves gitignored in its own repo cannot land on the branch this
  // gate's PR stamp protects (no `git add -f` without an explicit commit,
  // still covered by this gate's own git-write branch) -- mirrors the
  // sibling worktree-required gate's identical exemption (~line 965) one-for
  // -one, including its allow breadcrumb's event type and data shape, so a
  // gitignored scratch write (the draft PR body itself, composed before the
  // PR exists) is never blocked by the very gate that demands the PR.
  // `targetPath` here always comes from `fileToolTargetPath`, which already
  // gates on `GATE_COVERAGE.tools`, so this stays file-tool-only with no
  // extra scoping needed. Logged against `ctx.runDir`, NOT `ctx.ownedRun` --
  // unlike the worktree-required gate (which can fire before any run dir is
  // bound to this checkout at all), this gate already requires `ctx.runDir`
  // to be resolved before it ever reaches this function (the `if
  // (!ctx.runDir) return {};` guard above in checkBookkeepingStampsGate), so
  // the same "#1431 audit" reasoning this gate's own stamp-denial breadcrumbs
  // already follow applies here too: this is about the run bound to THIS
  // checkout, not about which run the calling session happens to own.
  if (isUntrackedOrIgnored(repoRoot, targetPath, { env: ctx.env })) {
    const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
    ctxLib.appendEvent(ctx.runDir, 'gate-exempt-gitignored', { tool: toolName, path: targetPath, ...testTag });
    return true;
  }
  return false;
}

// Shared outcome for both stamp checks in checkBookkeepingStampsGate below —
// each is an always-return branch (see the header comment there), so this
// returns the value the caller returns directly. A provably foreign-owned
// run (isForeignSessionCall above) downgrades the deny to an allow + warning;
// otherwise it denies. Only the stamp name and the two message bodies vary.
// #1431 audit: both appendEvent calls below deliberately use ctx.runDir, not
// ctx.ownedRun — checkBookkeepingStampsGate is entirely about "does the run
// assigned to THIS checkout carry its required stamps yet," a fact about the
// checkout/worktree, not about which run this session happens to own; every
// other signal in this function (ctx.runState, hasMaterializeCommit, the
// prExempt cache) is already scoped to ctx.runDir the same way. This is the
// session-agnostic worktree-bookkeeping comparison AC2 carves out, not the
// #1431 attribution-guess hazard (which is specific to resolveRun's
// 'fallback' arm guessing at an UNRELATED run with no worktree binding at
// all — ctx.runDir here is never that: it's the run this checkout's own
// binding names).
function stampCheckOutcome(ctx, stamp, wtRoot, warnings, warnText, denyText, isForeign) {
  if (isForeign) {
    ctxLib.appendEvent(ctx.runDir, 'wd-foreign-session', { stamp, worktree: wtRoot });
    warnings.push(warnText);
    return {};
  }
  // #1798: the two session-id values isForeignSessionCall itself compares —
  // an unset ownerSessionId (never recorded, e.g. an env-var-propagation gap
  // in the original record-worktree call) is indistinguishable, by that
  // function alone, from a genuinely-owning session whose stamp just hasn't
  // landed yet. Recording both here turns a future occurrence of this shape
  // into a one-events.jsonl-read diagnosis (ownerSessionId: null means
  // "ambiguous, not necessarily foreign") instead of a fresh investigation —
  // the reporter's own original ask. `null`, never `undefined`, so the field
  // is always present in the written JSON.
  const ownerSessionId = (ctx.runState && typeof ctx.runState.sessionId === 'string' && ctx.runState.sessionId) || null;
  const callerSessionId = (ctx.input && typeof ctx.input.session_id === 'string' && ctx.input.session_id) || null;
  ctxLib.appendEvent(ctx.runDir, 'bookkeeping-stamp-deny', { stamp, worktree: wtRoot, ownerSessionId, callerSessionId });
  return denyResult(denyText);
}

// Bookkeeping-stamps gate: build/SKILL.md Spec Step 1 marks record-worktree
// (Common Step 1 Step 4.5) and, under integration-model: pr-first, the
// PR-early lifecycle's draft-PR open (Step 6) as non-skippable — a build
// agent's own "already satisfied by prior work" judgment has twice (IL-131,
// its recurrence on record #893) swept past both anyway despite the bolded
// prose. This is the mechanical backstop: once THIS run's materialize commit
// has landed (hasMaterializeCommit above — the exact precondition both
// sub-steps are documented to precede), a covered call is denied while either
// stamp is still missing — EXCEPT the PR-stamp branch's own one-shot
// exemption (#989, hasNoUpstreamYet above) for the initial publish push that
// pr-early-run-lifecycle.md Step 2 itself performs: without it, that push is
// indistinguishable from any other pre-PR write and gets denied by this same
// gate, making Step 6 structurally impossible to ever complete.
//
// Four checks now compose here, in this order:
//   1. Coverage + cheap outs — the tool isn't covered, `ctx.runDir` itself
//      never resolved (a run dir that resolved but has no run-state.json yet
//      is NOT this case — see #1456 below), the run is already clean, BOTH
//      stamps are already present OR the worktree stamp is present and the
//      PR stamp is durably not required
//      (`runState.prExempt` — the common case once a run's first covered call
//      after the worktree stamp has resolved its PR posture, and the one
//      that must never pay for a git/gh spawn again for the rest of the
//      run), or the call site is outside a linked worktree.
//   2. Scoping — a Bash git target in an unrelated repository is not this
//      run's business (mirrors E1's own mainRoot/actualMainRoot foreign-repo
//      check below), an Edit/Write/NotebookEdit whose own target resolves
//      outside this run's repository entirely is likewise not this run's
//      business (the file-tool branch's own foreign-target scoping, #1678),
//      and a write to the pipeline-bookkeeping tree or policy.yml is exempt
//      (isStampsGateExemptTarget above).
//   3. This run's materialize commit hasn't landed yet (hasMaterializeCommit
//      above) — Common Step 1 is still legitimately in progress.
//   4. The two stamp checks themselves — record-worktree unconditionally,
//      record-pr whenever prStampReleased (above) does not release the call:
//      it releases a run not pinned `integration-model: pr-first`
//      (resolveRunPinnedIntegrationModel above), a first publish only on its
//      Step 1 line, and anything else on a memoized `prExempt` or a logged degrade.
//      The first time this branch proves no tracked-branch PR-stamp denial is
//      possible (model resolved cleanly to non-pr-first, or pr-first with
//      the degrade already logged), it persists `prExempt: true` to
//      run-state.json so every later covered call short-circuits at check 1
//      -- except an all-push call, which still reaches the PR branch because
//      a first publish needs its Step 1 line (prStampReleased) --
//      instead of re-paying repoInfo + hasMaterializeCommit + this
//      resolution — each hook invocation is a fresh process, so an in-memory
//      cache would not survive between calls; run-state.json is the durable
//      store already threaded through `ctx.runState` on every call. Both
//      cached conditions are permanent for the life of the run (the model is
//      pinned once at run start per `_shared/integration-model.md` and never
//      re-derived mid-run; decisions.md is append-only, so a logged degrade
//      line never disappears), so the cache can never produce a false allow
//      later. See the PR-stamp branch below for the two cases that must NOT
//      be cached as `prExempt`: a caught resolution exception, and a degraded
//      detection (#4578; memoized run-scoped instead, #4830).
// Ambiguity resolves to allow throughout, same posture as E1.
//
// A provably foreign-owned run (isForeignSessionCall above) downgrades either
// deny to an allow + warning collected into `warnings`, exactly as E1 does —
// the deny's own remediation command (`record-worktree --run "{ctx.runDir}"`)
// would otherwise instruct the agent to overwrite a live sibling session's
// run-state.json, which docs/hooks.md names as a corruption hazard. Collected
// rather than returned early so a warn never short-circuits runInner past E1
// (the IMPORTANT-3 lesson checkTeardownGate already records); run() attaches
// every collected note to whatever outcome runInner reaches.
//
// `deps.resolveIntegrationModel` is a full test-only override of the PR-stamp
// branch's model resolution, bypassing resolveRunPinnedIntegrationModel
// entirely when provided — a sandboxed test fixture repo has no real
// GitHub-backed remote, so real resolution can only ever return 'local-merge'
// in a test; injecting it is what lets the pr-first deny path be exercised at
// all (gh-api-module-pattern's injectable-runner convention). Unused by the
// worktree-stamp check. `deps.fsImpl` is forwarded to this gate's own
// canonicalRealpath calls (#3682).
function checkBookkeepingStampsGate(ctx, commandGitTargets, deps = {}, warnings = []) {
  const fsImpl = deps.fsImpl;
  const toolName = ctx.input && ctx.input.tool_name;
  const isFileTool = GATE_COVERAGE.tools.includes(toolName);
  const isGitWrite = toolName === 'Bash' && Array.isArray(commandGitTargets) && commandGitTargets.length > 0;
  if (!isFileTool && !isGitWrite) return {};
  if (!ctx.runDir) return {};
  // ctx.runState is null both when no run resolved (already excluded above)
  // AND when a real, adopted run dir exists but record-worktree never ran
  // yet (bin/hooks.js: `runState = runDir ? ctxLib.readRunState(runDir) :
  // null`, and readRunState returns null on a missing run-state.json the
  // same way it does on a missing run dir). Only the first case is "nothing
  // to gate" — the second is exactly the materialize-then-implement-directly
  // shortcut this gate exists to catch (#1456), so it must fall through to
  // the same stamp checks below as an explicit `runState.worktree` unset,
  // not no-op here.
  const runState = ctx.runState || {};
  if (runState.status === 'clean') return {};
  // All three stamps already recorded, OR the worktree+claim stamps are
  // recorded and the PR stamp is durably exempt (`prExempt`, memoized by the
  // PR-stamp branch below the first time it proves no further denial is
  // possible; an all-push call is the one exception, below): neither deny
  // branch below can fire, so reach the same `{}`
  // here instead of paying for repoInfo's git spawn, hasMaterializeCommit's
  // git spawn, and (on the PR branch) a possible network-touching `gh` call —
  // on EVERY covered tool call of the run, including a `local-merge` run's
  // steady state, which never sets `runState.pr` and previously never
  // reached this short-circuit at all. `prExempt` short-circuits every call
  // except an all-push one (`allPush`): a first publish still needs its Step 1
  // line (prStampReleased, #4344), so that call reaches the PR branch below.
  // The test is `allPush`, not `firstPublish`, because `firstPublish` spawns
  // git per target (hasNoUpstreamYet) -- the cost this short-circuit avoids.
  //
  // `runState.claimExempt` MUST be part of this condition (#2636) — a prior
  // version of this comment argued it was safe to omit because "the
  // claim-stamp branch runs strictly BEFORE the worktree-stamp branch in
  // source order, so by the time runState.worktree is ever set at all,
  // claimExempt must already have been memoized." That invariant does not
  // hold: `runState.worktree` and `runState.pr` are stamped by Common
  // Step 1/6, both well BEFORE this run's materialize commit ever lands —
  // and the claim-log branch below is gated on `hasMaterializeCommit`, so it
  // cannot run (and therefore cannot memoize `claimExempt`) until AFTER
  // worktree+pr are already set. Without `claimExempt` here, this
  // short-circuit fired on every covered call from that point on and the
  // claim-log branch became unreachable dead code — confirmed against a
  // real 13-record run (`2026-09-20T002426-record-1235`): zero `claim-log`
  // `bookkeeping-stamp-deny`/`wd-foreign-session` events across 43 commits
  // made after the branch landed, even though a direct replay of
  // `hasLoggedClaim()` against that run's own `decisions.md` shows every one
  // of its 13 record numbers would have classified as "missing claim" had
  // the branch ever executed.
  const allPush = isGitWrite && commandGitTargets.every((t) => t.action === 'push');
  if (runState.worktree && (runState.pr || (runState.prExempt && !allPush)) && runState.claimExempt) return {};

  const { repoRoot: wtRoot, isLinkedWorktree, indeterminate } = wtDetect.repoInfo(ctx.cwd, {}, { env: ctx.env });
  if (indeterminate || !wtRoot || !isLinkedWorktree) return {};

  // Foreign-repo scoping for the Bash branch (whole-branch review I2.2):
  // `git -C /some/other/repo commit` issued from inside this worktree targets
  // an entirely unrelated repository, and this run's bookkeeping has nothing
  // to say about it. Compares each target's own main-checkout root against
  // this worktree's — the identical mainRoot/actualMainRoot shape E1 uses in
  // runInner below, including its posture on the unprovable cases: an
  // unresolvable mainRoot here skips the check entirely (prior behavior
  // preserved), and a target whose own main root can't be resolved is not a
  // match. Only if NOT ONE target belongs to this project does the call go
  // un-gated — one in-project target is enough to keep the gate armed.
  if (isGitWrite) {
    const mainRoot = canonicalRealpath(wtDetect.mainCheckoutRoot(wtRoot), { fsImpl });
    if (mainRoot) {
      const ownsATarget = commandGitTargets.some(
        (t) => canonicalRealpath(wtDetect.mainCheckoutRoot(t.dir), { fsImpl }) === mainRoot,
      );
      if (!ownsATarget) return {};
    }
  }

  // Foreign-target scoping for the file-tool branch (#1678): an
  // Edit/Write/NotebookEdit whose OWN target path resolves outside any git
  // repository at all (a session scratchpad, e.g. under
  // /private/tmp/claude-*/.../scratchpad/**) — or inside an unrelated repo
  // entirely — is not this run's implementation work, mirroring the
  // Foreign-repos rule the isGitWrite branch already applies above. The
  // isFileTool branch previously gated on `ctx.cwd` (the calling session)
  // being inside a linked worktree, with no check that the write's own
  // TARGET was anywhere near that worktree — this closes that gap. Fails
  // CLOSED on an unprovable target (`indeterminate: true`), matching every
  // other file-tool exemption in this file (isPipelineBookkeeping,
  // isStampsGateExemptTarget): only a DEFINITIVE "not a repo" or "different
  // repo" answer exempts; an unresolvable target falls through to the
  // existing (denying) checks below, unchanged. Two more fail-closed layers
  // (whole-branch review findings 1+2, #1678):
  //   - `fileTargetPath` must be ABSOLUTE, mirroring isPipelineBookkeeping /
  //     realTarget / isUntrackedOrIgnored's own guard above — a relative
  //     path resolves against the HOOK PROCESS's cwd (repoInfo's internal
  //     path.resolve), not the calling session's `ctx.cwd`, so a relative
  //     target is unprovable here and must fall through unchanged, exactly
  //     like an indeterminate one.
  //   - `mainCheckoutRoot` returning null is NOT itself a "different repo"
  //     signal — it also means "the answer is unknown" (an EACCES/ELOOP/EIO
  //     stat, an unreadable/unparseable .git file, a gitdir outside
  //     .git/worktrees/ — see that function's own header). Only a
  //     resolved-AND-different targetMainRoot exempts; an unresolvable one
  //     falls through. A target that repoInfo itself already proved has NO
  //     repo root at all (the scratchpad case, targetRoot null but NOT
  //     indeterminate) still exempts on its own, unconditionally.
  if (isFileTool) {
    const fileTargetPath = fileToolTargetPath(toolName, ctx.input && ctx.input.tool_input);
    if (fileTargetPath && path.isAbsolute(fileTargetPath)) {
      // Resolve a symlink AT THE LEAF before asking repoInfo where the target
      // lives -- otherwise a symlink whose own location sits outside any repo
      // (e.g. a session scratchpad) but whose target resolves inside this
      // run's protected worktree would let the write bypass this gate
      // entirely, the same bypass class `realTarget()` (above) already
      // exists to close for `isPolicyFile`. A path with nothing at the leaf
      // yet (an ordinary new-file Write) is passed through UNRESOLVED on
      // purpose -- repoInfo's own nearestExistingDir already walks up to the
      // nearest existing ancestor correctly for that case, and resolving
      // only the parent here too would narrow that walk-up to one level.
      let resolvedTargetPath = fileTargetPath;
      let danglingSymlink = false;
      try {
        if (fs.lstatSync(fileTargetPath).isSymbolicLink()) {
          const real = canonicalRealpath(fileTargetPath, { fsImpl });
          if (real) resolvedTargetPath = real;
          else danglingSymlink = true; // exists but unresolvable -> unprovable, fail closed
        }
      } catch { /* nothing at this path yet -- ordinary new-file case, use the literal path */ }
      if (!danglingSymlink) {
        const { repoRoot: targetRoot, indeterminate: targetIndeterminate } = wtDetect.repoInfo(resolvedTargetPath, {}, { env: ctx.env });
        if (!targetIndeterminate) {
          if (!targetRoot) return {}; // provably not a repo at all -- unconditional, matches the comment above
          const mainRoot = canonicalRealpath(wtDetect.mainCheckoutRoot(wtRoot), { fsImpl });
          const targetMainRoot = mainRoot && canonicalRealpath(wtDetect.mainCheckoutRoot(targetRoot), { fsImpl });
          if (targetMainRoot && targetMainRoot !== mainRoot) return {}; // provably a different repo
        }
      }
    }
  }

  if (isStampsGateExemptTarget(ctx)) return {};

  if (!hasMaterializeCommit(wtRoot, ctx.runDir, { env: ctx.env })) return {};

  // #2526: mirrors the PR-stamp branch below exactly, one step earlier in
  // the pipeline — flow's Step 2.8 claim happens before Step 4's build (and
  // therefore before this run's materialize commit could ever land), so by
  // the time hasMaterializeCommit is true, every one of this run's records
  // should already carry a "Step 2.8: claimed #{n}" decisions.md line
  // (flow/claim-targets.md). `work-backend: local-files` has no claim
  // infrastructure at all and is exempted unconditionally, same posture as
  // this file's other backend-scoped checks.
  if (!runState.claimExempt) {
    const workBackend = readWorkBackend(wtRoot);
    if (workBackend === 'github-issues') {
      const recordNumbers = getMaterializedRecordNumbers(wtRoot, ctx.runDir);
      const missing = recordNumbers.filter((n) => !hasLoggedClaim(ctx.runDir, n));
      if (missing.length > 0) {
        const missingList = missing.map((n) => `#${n}`).join(', ');
        return stampCheckOutcome(
          ctx, 'claim-log', wtRoot, warnings,
          `claude-tweaks: pipeline run ${path.basename(ctx.runDir)} has a landed materialize commit but no recorded ` +
          `Step 2.8 claim log for ${missingList}; allowing this call because it comes from a different session than ` +
          `the one that recorded the run. If this IS that pipeline's work, log the claim from the owning session ` +
          `rather than stamping another session's run state (docs/hooks.md).`,
          `claude-tweaks: a materialize commit already landed in ${wtRoot} but decisions.md carries no "Step 2.8: ` +
          `claimed #{n}" line for ${missingList} — flow/claim-targets.md's Step 2.8 claim step is non-skippable, ` +
          `even when Spec Step 2 judges no further implementation is needed [IL-131]. Claim the missing target(s) via ` +
          `bin/claim-targets.js and log it: node "${pluginRoot(ctx.env)}/bin/log-decision.js" --run "${ctx.runDir}" ` +
          `--section "/flow" --step "Step 2.8" --status AUTO --reversibility high --text "claimed #{n} ` +
          `(bin/claim-targets.js, transport: {git|contents-api|mcp})"`,
          isForeignSessionCall(ctx),
        );
      }
      ctxLib.writeRunState(ctx.runDir, { claimExempt: true }, { env: ctx.env });
    } else {
      ctxLib.writeRunState(ctx.runDir, { claimExempt: true }, { env: ctx.env });
    }
  }

  if (!runState.worktree) {
    return stampCheckOutcome(
      ctx, 'record-worktree', wtRoot, warnings,
      `claude-tweaks: pipeline run ${path.basename(ctx.runDir)} has a landed materialize commit but no recorded ` +
      `worktree assignment; allowing this call because it comes from a different session than the one that ` +
      `recorded the run. If this IS that pipeline's work, record it from the owning session — never with a bare ` +
      `record-worktree, which would target this run's state from outside it (docs/hooks.md).`,
      `claude-tweaks: a materialize commit already landed in ${wtRoot} but this run's worktree assignment was never ` +
      `recorded — build/worktree-setup.md Step 4.5 (record-worktree) is non-skippable, even when Spec Step 2 judges no ` +
      `further implementation is needed [IL-131]. Run: node "${pluginRoot(ctx.env)}/bin/hooks.js" record-worktree --run "${ctx.runDir}" "${wtRoot}"`,
      isForeignSessionCall(ctx) || hasDistinctOwnedRun(ctx),
    );
  }

  if (!runState.pr) {
    // The release rule is prStampReleased above, which lib/phase-exit/phase-exit.js's
    // prPushReleased also calls for the push phase-exit.js makes itself (#4026, #4344);
    // a new release condition goes in that one function.
    // Model resolution moved ahead of the #989 exemption below (#1800) — the
    // exemption's own precondition now depends on `model` (a resolved
    // `local-merge` run never runs pr-early-run-lifecycle.md's Step 1 at all,
    // so it must stay exempt on hasNoUpstreamYet alone; only `pr-first` gains
    // the added Step-1 precondition).
    const override = deps && deps.resolveIntegrationModel;
    const mainRoot = wtDetect.mainCheckoutRoot(wtRoot) || wtRoot;
    let model;
    // Tracks whether `model` came from a genuine resolution vs. the catch's
    // fail-open fallback — only a genuine resolution is a provable verdict
    // safe to cache below; a caught exception is a transient failure (e.g. a
    // flaky `gh` call) that a later, unmemoized call might resolve
    // differently, including to `pr-first`. A detection that degraded (#4578
    // Decision Q5: the forge probe timed out, then failed on retry, so the
    // `local-merge` it returned is a fallback, not a verdict) is the same kind
    // of transient failure and clears `modelResolved` too.
    let modelResolved = true;
    let degraded = false;
    const onDegrade = () => { degraded = true; };
    // Hook-bounded, never gh-timeout-ms — see resolveRunPinnedIntegrationModel's
    // comment (#4578 Q2).
    try {
      model = override
        ? override(mainRoot, { onDegrade })
        : resolveRunPinnedIntegrationModel(mainRoot, ctx.runDir, { timeoutMs: HOOK_FORGE_PROBE_TIMEOUT_MS, degradeMemoTtlMs: FORGE_DEGRADE_MEMO_TTL_MS, onDegrade, env: ctx.env, homeDir: ctx.homeDir });
    } catch {
      model = 'local-merge'; // fail open: an unresolvable model is not provably pr-first
      modelResolved = false;
    }
    // Decision Q5: a degraded detection is never cached as `prExempt`, exactly
    // like the catch branch above. After a degrade the next covered call detects
    // again once the run's degrade memo expires (#4830); after a catch it detects
    // at once, since the catch branch writes no memo. A memo hit arrives through
    // `onDegrade` too, so it never persists `prExempt` either.
    if (degraded) modelResolved = false;
    // #989: exempt an in-flight initial publish (see hasNoUpstreamYet above)
    // once the model is resolved — prStampReleased decides it, and this is a narrow,
    // one-shot allowance for THIS call only, never persisted as `prExempt`, so a
    // push to an already-tracked branch (Step 2 already ran once, `gh pr create`
    // never followed it) goes to prStampReleased's tracked rules (`prExempt` or a
    // logged FAILED line can release it) and otherwise gets the `record-pr` deny
    // below, preserving the "keep pushing forever, never open the PR" case IL-131
    // exists to close. Applies only to the Bash/git branch (`commandGitTargets`) — an
    // Edit/Write/NotebookEdit call (`commandGitTargets` null) is never a
    // push and always continues past this check.
    const firstPublish = Array.isArray(commandGitTargets) && commandGitTargets.length > 0
      && commandGitTargets.every((t) => t.action === 'push' && hasNoUpstreamYet(t.dir, { env: ctx.env }));
    // #1800: a resolved `local-merge` model never runs Step 1 (the whole
    // file is skipped for it), so it stays exempt exactly as before —
    // only `pr-first` gains the added precondition. `firstPublish` answers
    // "is this the branch's first publish push?" — it does not answer "did
    // Step 1 run first?". A `pr-first` push additionally requires every
    // target's branch to carry a Step 1 outcome line in decisions.md before
    // the push it precedes is let through, so the branch name is read (and
    // `currentBranchName` spawns) only under `pr-first`.
    let branch = null;
    if (firstPublish && model === 'pr-first') {
      const branches = commandGitTargets.map((t) => currentBranchName(t.dir, { env: ctx.env }));
      const [first] = branches;
      if (first && branches.every((b) => b === first)) branch = first;
    }
    const released = prStampReleased({ runState, runDir: ctx.runDir, branch, model, hasNoUpstream: firstPublish });
    if (firstPublish) {
      if (released) return {}; // one-shot: never persisted as prExempt
      return stampCheckOutcome(
        ctx, 'record-pr-step1', wtRoot, warnings,
        `claude-tweaks: pipeline run ${path.basename(ctx.runDir)} resolves integration-model: pr-first and this ` +
        `branch has never been pushed, but this call comes from a different session than the one that recorded ` +
        `the run; allowing it. If this IS that pipeline's work, run pr-early-run-lifecycle.md Step 1 from the ` +
        `owning session rather than stamping another session's run state (docs/hooks.md).`,
        `claude-tweaks: this project resolves integration-model: pr-first and this branch has never been pushed, ` +
        `but decisions.md carries no "PR-early run lifecycle:" line for it — pr-early-run-lifecycle.md Step 1 (the ` +
        `\`gh pr list --head {branch} --state all\` reuse/reopen check) must run and log its outcome before this ` +
        `initial publish push proceeds [IL-131], so a leftover PR from an earlier attempt on this branch name is ` +
        `found and reused/reopened rather than collided with (#903). Run Step 1's check now; if it already ran, log ` +
        `its outcome to decisions.md, e.g.: node "${pluginRoot(ctx.env)}/bin/log-decision.js" --run "${ctx.runDir}" ` +
        `--status AUTO --reversibility n/a --text "PR-early run lifecycle: no existing PR for {branch}; creating."`,
        isForeignSessionCall(ctx),
      );
    }
    if (!released) {
      return stampCheckOutcome(
        ctx, 'record-pr', wtRoot, warnings,
        `claude-tweaks: pipeline run ${path.basename(ctx.runDir)} resolves integration-model: pr-first and has a ` +
        `landed materialize commit but no recorded PR; allowing this call because it comes from a different session ` +
        `than the one that recorded the run. If this IS that pipeline's work, open and record the PR from the ` +
        `owning session rather than stamping another session's run state (docs/hooks.md).`,
        `claude-tweaks: this project resolves integration-model: pr-first and a materialize commit already landed in ` +
        `${wtRoot}, but no PR is recorded for this run — build/worktree-setup.md Step 6 (the PR-early lifecycle draft-PR ` +
        `open, _shared/pr-early-run-lifecycle.md) is non-skippable, even when Spec Step 2 judges no further ` +
        `implementation is needed [IL-131]. Open it now, or — if the push/PR-create genuinely failed — log the ` +
        `mandatory "PR-early run lifecycle: ... FAILED" line to decisions.md per pr-early-run-lifecycle.md with: ` +
        `node "${pluginRoot(ctx.env)}/bin/log-decision.js" --run "${ctx.runDir}" --section "/build" --status AUTO ` +
        `--reversibility "n/a" --text "PR-early run lifecycle: <push|gh pr create> of <branch> FAILED (<reason>); ` +
        `run proceeds local-only, no PR opened"`,
        isForeignSessionCall(ctx),
      );
    }
    // No further tracked-branch PR-stamp denial is possible for the rest of this run: model
    // resolved cleanly to something other than pr-first (the run's pin is
    // fixed at run start and never re-derived — `_shared/integration-model.md`
    // — so it cannot later flip to pr-first), or it resolved pr-first but the
    // degrade line already landed in decisions.md (append-only — once present
    // it is permanent). Persist the verdict so every later covered call for
    // this run — except an all-push call, which still reaches this branch
    // because a first publish needs its Step 1 line — hits the check-1
    // short-circuit above instead of re-paying
    // repoInfo + hasMaterializeCommit + this same resolution. Skipped when
    // `modelResolved` is false (the catch above fired, or the forge detection
    // itself degraded — #4578 Q5) — see its comment.
    if (modelResolved) {
      ctxLib.writeRunState(ctx.runDir, { prExempt: true }, { env: ctx.env });
    }
  }

  return {};
}

// #3225: dispatch config gate (block tier). /claude-tweaks:dispatch Step 5
// binds the group's minted run dir to its worktree BEFORE call 1 with
// `hooks.js record-worktree --run <dir> <wt> --dispatch`
// (dispatch/sibling-session-check.md), stamping a permanent `dispatched: true`.
// Until /claude-tweaks:flow Step 3's Manifesto writes {runDir}/config.yml,
// every Bash git write (the same commandGitTargets classification
// checkBookkeepingStampsGate uses: commit incl. --amend, push, mv, rm,
// update-ref, apply — not merge/rebase) in that bound worktree is denied, so a
// first call that bypassed /flow is stopped at its first commit instead of
// after a full build. The #2837 post-hoc first-call artifact check
// (dispatch/two-call-gate.md) stays the backstop for a call that hand-writes
// config.yml.
//
// Resolution is ctx.ownedRun (resolveRun: session id AND recorded worktree
// binding, #1098/#1099) plus classifyOwnership === 'mine' — NEVER ctx.runDir.
// #3225's premise probe measured ctx.runDir (the session-agnostic newest
// non-terminal run) resolving an unrelated sibling run from inside a bound
// worktree, from both the dispatching session and its Task subagent.
//
// A deny needs positive evidence on every axis; anything unprovable is a
// no-op (never-break-a-session): no owned run, an unreadable or malformed
// run-state.json, no `dispatched: true` marker (every non-dispatched run,
// including a standalone /build record-mode run that legitimately has no
// config.yml), a `clean` run, a caller outside a linked worktree or an
// indeterminate git answer, a binding that is not provably the caller's own
// worktree, or no git-write target inside that worktree.
function dispatchConfigDenyReason(configPath) {
  return 'claude-tweaks: git write blocked — `/claude-tweaks:flow` Step 3 (Manifesto) has not written config.yml '
    + `for this dispatched run (${configPath} is missing). This worktree is bound to a /claude-tweaks:dispatch run `
    + '(run-state.json `dispatched: true`), so its first call must run /claude-tweaks:flow, whose Step 3 writes '
    + 'config.yml before Step 4\'s materialize commit. Remedy: if you are already running /claude-tweaks:flow, run '
    + 'its Step 3 (Manifesto) now so it writes config.yml; otherwise invoke /claude-tweaks:flow via the Skill tool. '
    + 'Never hand-write config.yml or edit run-state.json. A record-worktree re-stamp does not clear this deny, and '
    + 'this deny does not count toward any re-stamp/retry budget. Once config.yml exists, retry this same command '
    + 'unchanged — nothing about the commit itself needs to change.';
}

function checkDispatchConfigGate(ctx, commandGitTargets, deps = {}) {
  const toolName = ctx.input && ctx.input.tool_name;
  if (toolName !== 'Bash' || !Array.isArray(commandGitTargets) || commandGitTargets.length === 0) return {};
  const owned = ctx.ownedRun || {};
  if (typeof owned.dir !== 'string' || !owned.dir) return {};
  const state = ctxLib.readRunState(owned.dir);
  if (!state || typeof state !== 'object' || state.dispatched !== true) return {};
  if (state.status === 'clean') return {};
  const configPath = path.join(owned.dir, 'config.yml');
  if (fs.existsSync(configPath)) return {};
  const cwd = typeof ctx.cwd === 'string' ? ctx.cwd : '';
  if (!cwd || !path.isAbsolute(cwd)) return {};
  const { repoRoot: wtRoot, isLinkedWorktree, indeterminate } = wtDetect.repoInfo(cwd, {}, { env: ctx.env });
  if (indeterminate || !wtRoot || !isLinkedWorktree) return {};
  const sessionId = ctx.input && typeof ctx.input.session_id === 'string' ? ctx.input.session_id : null;
  if (ctxLib.classifyOwnership({ sessionId, cwd }, state, { env: ctx.env }) !== 'mine') return {};
  const fsImpl = deps.fsImpl;
  const bound = canonicalRealpath(wtRoot, { fsImpl });
  if (!bound) return {};
  const topOf = deps.toplevel || toplevel;
  const hitsBound = commandGitTargets.some((t) => {
    const top = t && t.dir ? topOf(t.dir, { env: ctx.env }) : null;
    return Boolean(top) && canonicalRealpath(top, { fsImpl }) === bound;
  });
  if (!hitsBound) return {};
  const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
  ctxLib.appendEvent(owned.dir, 'gate-denial', { tool: 'Bash', gate: 'dispatch-config', worktree: bound, ...testTag }, owned.attribution);
  return denyResult(dispatchConfigDenyReason(configPath));
}

// `warnings` collects every allow-but-warn note raised anywhere in this pass
// (checkTeardownGate's foreign-owned teardown, checkBookkeepingStampsGate's
// foreign-owned run); run() attaches them all to whatever outcome is reached.
// `deps` is run()'s own pass-through of its test-only override bag — see
// run()'s header comment below — forwarded verbatim to checkReviewConsoleAskGate,
// checkDispatchPromptGate, checkTeardownGate, checkPipelineShadowGuard,
// checkInflightPrGate, checkDispatchConfigGate and checkBookkeepingStampsGate as their own `deps`
// parameter, and read directly by E1 at the tail of this function.
function runInner(ctx, indeterminateTargets, warnings, deps) {
  // #3712: no other gate applies to AskUserQuestion.
  if (ctx.input && ctx.input.tool_name === 'AskUserQuestion') return checkReviewConsoleAskGate(ctx, deps);
  // #4589: no other gate applies to Agent/Task. Required lazily inside the try, as withGuardRewrite
  // requires guard-rewrite.js: a load-time fault in dispatch-prompt-gate.js (or the task-call.js it
  // requires) must cost only this gate, never this module's load (every Bash/Edit/Write deny gate).
  if (ctx.input && (ctx.input.tool_name === 'Agent' || ctx.input.tool_name === 'Task')) {
    let promptGate;
    try { promptGate = require('./dispatch-prompt-gate'); } catch { return {}; }
    return promptGate.checkDispatchPromptGate(ctx, deps, denyResult);
  }

  const teardown = checkTeardownGate(ctx, warnings, deps);
  if (teardown.json) return teardown;

  const shadow = checkPipelineShadowGuard(ctx, deps);
  if (shadow.json) return shadow;

  const command = ctx.input && ctx.input.tool_name === 'Bash' && ctx.input.tool_input
    && typeof ctx.input.tool_input.command === 'string' ? ctx.input.tool_input.command : null;

  // #2065: the one resolvedGitSegments walk shared by checkGitStashWarn,
  // checkWorktreeRequired's Bash branch above, and the E1 loop below —
  // parsing the same command/cwd through a quote-aware segment/token walk
  // three times per invocation (once per consumer) was pure repeated work.
  const segments = command ? resolvedGitSegments(command, ctx.cwd, walkOptions(ctx.cwd)) : null;
  checkGitStashWarn(segments, warnings, ctx.env);
  checkProcessKillWarn(command, ctx.cwd, warnings);
  const commandGitTargets = segments ? gitTargetsFrom(segments) : null;

  const gate = checkWorktreeRequired(ctx, commandGitTargets, indeterminateTargets);
  if (gate.json) return gate;

  const psGate = checkPowershellOpaqueCommand(ctx);
  if (psGate.json) return psGate;

  // #6143: required lazily inside the try, as the Agent/Task gate is above: a load-time fault in
  // inflight-pr-gate.js (or a module it requires) must cost only this gate, never the gates after it.
  if (ctx.input && ctx.input.tool_name === 'Bash') {
    let inflightGate;
    try { inflightGate = require('./inflight-pr-gate'); } catch { inflightGate = null; }
    const inflight = inflightGate ? inflightGate.checkInflightPrGate(ctx, deps, denyResult) : {};
    if (inflight.json) return inflight;
  }

  // #3225: before the stamps gate — config.yml is Step 3's write, which the
  // documented order puts ahead of every stamp-bearing commit.
  const dispatchConfig = checkDispatchConfigGate(ctx, commandGitTargets, deps);
  if (dispatchConfig.json) return dispatchConfig;

  const stamps = checkBookkeepingStampsGate(ctx, commandGitTargets, deps, warnings);
  if (stamps.json) return stamps;

  if (!ctx.runDir || !ctx.runState || !ctx.runState.worktree) return {};
  if (ctx.runState.status === 'clean') return {};
  if (ctx.input.tool_name !== 'Bash') return {};
  if (typeof command !== 'string' || !command) return {};
  const fsImpl = deps && deps.fsImpl;
  const topOf = (deps && deps.toplevel) || toplevel;
  const assigned = canonicalRealpath(ctx.runState.worktree, { fsImpl });
  if (!assigned) return {};

  // Multi-run project: the fallback resolver in bin/hooks.js always picks the
  // newest non-terminal run, so a terminal committing in its OWN assigned
  // worktree can land here with ctx.runDir pointing at a DIFFERENT (newer)
  // run. Build the full set of live worktrees (this run's plus every other
  // non-terminal run's) so such a commit is allowed rather than false-denied.
  const otherWorktrees = new Map(); // realpath (excluding this run's own) -> run dir
  for (const { dir, state } of ctxLib.listRunDirsWithState(ctx.cwd)) {
    if (!state || !state.worktree) continue;
    const real = canonicalRealpath(state.worktree, { fsImpl });
    if (!real || real === assigned) continue;
    if (!otherWorktrees.has(real)) otherWorktrees.set(real, dir);
  }

  // #861: this run's assigned worktree is a linked worktree of some main
  // checkout — mainCheckoutRoot(assigned) resolves it via the fs-only
  // gitdir-pointer check (no git spawn needed, since `assigned`'s own `.git`
  // is always the worktree-marker FILE). The loop below compares it against
  // each target's own main-checkout root; the guard used to skip that step,
  // and so denied a commit in an out-of-repo scratch fixture repo exactly as
  // it denied one in the wrong in-project checkout.
  const mainRoot = canonicalRealpath(wtDetect.mainCheckoutRoot(assigned), { fsImpl });

  // #4303: E1 never reads the scanner's `lost` marker. A lost target's stand-in and the readings
  // beside it are checked here as ordinary targets, as base checked its collapsed paths
  // (policy-schema-coverage.md's "Where a relative target resolves").
  //
  // #1431 audit: every appendEvent call in this loop (wd-ambiguous,
  // wd-push-mismatch, wd-foreign-session, wd-deny below) deliberately uses
  // ctx.runDir, not ctx.ownedRun. E1 is, by this whole function's own header
  // comment, about "this checkout['s]" assigned pipeline run — a fact of the
  // WORKTREE, resolved the same session-agnostic way regardless of who is
  // calling (bin/hooks.js's own resolveRunDir(cwd, env) call for `runDir`
  // carries no session id at all, deliberately — see main()'s comment on
  // `runDir`/`runState`). Every event here documents what E1 decided about
  // THAT run, not an audit trail belonging to this session's own work — the
  // session-agnostic worktree-bookkeeping comparison AC2 carves out, not the
  // #1431 attribution-guess hazard (resolveRun's 'fallback' arm guessing at
  // an unrelated, unbound run — not what E1 resolves against here).
  for (const target of commandGitTargets || []) {
    const top = topOf(target.dir, { env: ctx.env });
    if (!top) continue; // cannot prove the target -> allow
    const actual = canonicalRealpath(top, { fsImpl });
    if (!actual) continue;
    if (actual === assigned) continue;
    if (otherWorktrees.has(actual)) {
      // Matches a DIFFERENT live run's worktree -> allow, but a commit isn't
      // provably in the run this hook resolved, so flag it for review.
      if (target.action !== 'push') {
        ctxLib.appendEvent(ctx.runDir, 'wd-ambiguous', { matched: actual });
      }
      continue;
    }
    if (mainRoot) {
      // actual's OWN main-checkout root: for a repo that is genuinely part of
      // this project (the main checkout itself, or another of its linked
      // worktrees), this resolves to the same mainRoot as `assigned`. For a
      // foreign repo (e.g. a scratch fixture repo elsewhere), it resolves to
      // that repo's own root instead — provably a different repository, so
      // this gate has nothing to enforce there. An unresolvable actualMainRoot
      // is unprovable, not a match, and also allows here (ambiguity -> allow).
      // Checked AFTER otherWorktrees so a genuinely sibling worktree (already
      // provably this project's own, via its live run-state record) is never
      // reclassified as foreign merely because its own mainCheckoutRoot lookup
      // is inconclusive.
      const actualMainRoot = canonicalRealpath(wtDetect.mainCheckoutRoot(actual), { fsImpl });
      if (actualMainRoot !== mainRoot) continue;
    }
    if (target.action === 'push') {
      ctxLib.appendEvent(ctx.runDir, 'wd-push-mismatch', { expected: assigned, actual, command: command.slice(0, 200) });
      continue;
    }
    const owner = typeof ctx.runState.sessionId === 'string' ? ctx.runState.sessionId : '';
    const caller = typeof ctx.input.session_id === 'string' ? ctx.input.session_id : '';
    // #1099: classify the caller's OWN resolved run (ctx.runState) via the
    // composite session+worktree-binding predicate instead of raw session-id
    // equality — a sibling of this same session, committing from a DIFFERENT
    // live worktree than ctx.runState records, must take the foreign branch
    // (allow + systemMessage) rather than falling through to wd-deny.
    // 'mine' and 'indeterminate' both preserve today's fall-through-to-deny.
    const ownershipVerdict = ctxLib.classifyOwnership({ sessionId: caller, cwd: ctx.cwd }, ctx.runState, { env: ctx.env });
    if (ownershipVerdict === 'foreign') {
      ctxLib.appendEvent(ctx.runDir, 'wd-foreign-session', { expected: assigned, actual, owner, caller, command: command.slice(0, 200) });
      return {
        exit: 0,
        json: {
          systemMessage:
            `claude-tweaks: pipeline run ${path.basename(ctx.runDir)} is active in worktree ${assigned}; ` +
            `allowing this commit because it comes from a different session. ` +
            `If this IS that pipeline's work, run it inside the worktree (git -C "${assigned}").`,
        },
      };
    }
    ctxLib.appendEvent(ctx.runDir, 'wd-deny', { expected: assigned, actual, session: caller || undefined, command: command.slice(0, 200) });
    const others = [...otherWorktrees.keys()];
    const othersNote = others.length ? ` Other active runs' worktrees: ${others.join(', ')}.` : '';
    return denyResult(
      `claude-tweaks working-directory discipline: this run's assigned worktree is ${assigned} but the commit targets ${actual}.` +
      othersNote +
      ` Re-run inside the worktree (cd "${assigned}") or use git -C "${assigned}". ` +
      `If this checkout is intentionally correct (e.g. finishing the branch), clear the assignment first: node "${pluginRoot(ctx.env)}/bin/hooks.js" close-run`,
    );
  }
  return {};
}

// Attaching the worktree-gate's indeterminate warning (and any collected
// allow-but-warn note — a foreign-owned teardown, a foreign-owned run's
// missing bookkeeping stamp) is done HERE, once, on whatever runInner
// returned — not at runInner's own return sites. runInner has a dozen of them
// and grows more over time; enumerating them to add a message is the exact
// shape `[IL-14]` records (an enumeration silently misses a path, and no test
// notices because the omission is invisible). This wrapper states the
// unconditional rule instead: every outcome, deny or allow, carries every
// collected note.
// `deps` (optional, default `{}`) is the ONE injection point run() offers a
// caller: a bag of test-only overrides forwarded verbatim to whichever inner
// gate declares its own `deps` parameter. Today that is
// checkBookkeepingStampsGate's `resolveIntegrationModel` override (see that
// function's header comment), `fsImpl` (an fs-like object every
// canonicalRealpath call resolves through, so a case-insensitive fake can stand
// in for the volume, #3682; it also backs checkTeardownGate's existence probe
// and its `findRunByWorktreePath` lookup, #3769, and checkDispatchPromptGate's
// reads), `toplevel` (replaces the `git rev-parse --show-toplevel` probe in E1
// and checkDispatchConfigGate), checkReviewConsoleAskGate's `readConsoleCeiling`,
// checkDispatchPromptGate's `mainCheckoutRoot`, `readRunState` and
// `loadTaskPrompt` (#4589, that module's header comment), and
// checkInflightPrGate's `readPrBody`, `mainCheckoutRoot`, `readRunState`,
// `readDecisions` and `fsImpl` (#6143, inflight-pr-gate.js's header comment), and
// checkGhReadGate's `agent`, `gateAbsent`, `typedReads`, `sleepSync`, `maxHoldMs`, `now`,
// `platform` and `pluginRoot` (#6727, gh-read-gate.js's comment above checkGhReadGate; run() sets
// `pluginRoot` from the event env, and a test's own value wins). The production
// call site (bin/hooks.js's `main()`) calls `mod.run({...})` with a single argument, so
// `deps` is always `{}` there; only a test passes a second argument. Adding
// this parameter is what lets a test exercise checkBookkeepingStampsGate's
// pr-first branch through run()'s own dispatch instead of calling the gate
// function directly, bypassing every gate ahead of it in runInner (record #1268).
function run(ctx, deps = {}) {
  ctxLib.requireEnv(ctx);
  // #6858: the lane's mode is a person's choice, so an agent's `ct-lane mode <value>` is refused in every mode (lane.js's
  // header lists the shapes caught). Required lazily inside the try: a load or run fault allows the call.
  const command = ctx.input && ctx.input.tool_name === 'Bash' && ctx.input.tool_input && ctx.input.tool_input.command;
  if (typeof command === 'string') {
    let refusal = null;
    try { refusal = require('./lane').modeChangeRefusal(command, ctx.cwd); } catch { /* a fault allows */ }
    if (typeof refusal === 'string') return denyResult(refusal);
  }
  const indeterminateTargets = [];
  const warnings = [];
  let out = runInner(ctx, indeterminateTargets, warnings, deps) || {};

  const notes = [...warnings];
  // #6727: a Bash call no gate decided asks the machine's agent before each typed gh read
  // (gh-read-gate.js's header comment). Required lazily inside the try, as runInner requires
  // inflight-pr-gate.js: a load fault there, or any throw, costs only this gate and allows.
  const decided = out.json && out.json.hookSpecificOutput && out.json.hookSpecificOutput.permissionDecision;
  if (!decided && ctx.input && ctx.input.tool_name === 'Bash') {
    let readGate = {};
    try { readGate = require('./gh-read-gate').checkGhReadGate(ctx, { pluginRoot: pluginRoot(ctx.env), ...deps }) || {}; } catch { /* costs only this gate: readGate stays {} */ }
    if (typeof readGate.deny === 'string') {
      const deny = denyResult(readGate.deny);
      // Merged, not replaced: no gate decided (permissionDecision is unset), but out.json may still carry other
      // top-level fields an earlier warn-tier check put there; the deny adds its own beside them.
      out = { ...out, ...deny, json: { ...(out.json || {}), ...deny.json } };
    } else {
      if (typeof readGate.notice === 'string' && readGate.notice) notes.push(readGate.notice);
      // The hint goes to the model with the allowed call (#6729); withGuardRewrite merges its rewrite in beside it.
      if (typeof readGate.context === 'string' && readGate.context) {
        const json = out.json || {};
        out = { ...out, exit: 0, json: { ...json, hookSpecificOutput: { ...json.hookSpecificOutput, hookEventName: 'PreToolUse', additionalContext: readGate.context } } };
      }
    }
  }
  if (indeterminateTargets.length) {
    // Deliberately says the check could not RUN, not that a policy was
    // skipped. Reaching here means findPolicyFile found a policy.yml
    // somewhere up the ancestor chain, or the main checkout's file via a
    // linked worktree (#4492), which is not the same as
    // worktree-always being on for this repo — that check needs a repoRoot
    // we never obtained. Claiming "the gate was not applied" would assert a
    // policy applied that may not exist.
    notes.push(
      `claude-tweaks: could not determine the git repo status of `
      + `${indeterminateTargets.join(', ')} (git did not answer — timeout under load, refused fork, or missing git). `
      + `The worktree-always check could not run for ${indeterminateTargets.length > 1 ? 'these paths' : 'this path'}, so `
      + `${indeterminateTargets.length > 1 ? 'they were' : 'it was'} allowed rather than denied, per the never-break-a-session rule. `
      + `If this project requires an isolated worktree, verify manually.`,
    );
  }
  if (!notes.length) return laneBefore(ctx, withRouting(ctx, out, deps), deps);

  const json = { ...(out.json || {}) };
  json.systemMessage = json.systemMessage ? [json.systemMessage, ...notes].join(' ') : notes.join(' ');
  // exit stays 0 on every path, deny included — the deny signal is the stdout
  // JSON's permissionDecision, never the exit code (see this file's header).
  return laneBefore(ctx, withRouting(ctx, { ...out, exit: 0, json }, deps), deps);
}

// #6858: a Bash call that was not denied hands the lane the text that will actually run (the routed or rewritten
// command when an outcome carries one, else the typed one), so its watcher can start. A denied call never reaches
// it. lane.js is required lazily inside the try (a load or run fault costs only the lane); `deps.laneHandler` is a test
// seam replacing that module (not lane.js's own `deps.lane`, which holds single-function overrides). #6859: beforeCall may
// wait here (holding mode), so it runs only after every gate above has decided; `deps.laneDeps` is the test seam that
// hands it the wait's clock and sleep (now, sleep, ...). Returns `out` unchanged.
function laneBefore(ctx, out, deps) {
  try {
    const hso = out.json && out.json.hookSpecificOutput;
    if (hso && hso.permissionDecision === 'deny') return out;
    const input = ctx && ctx.input;
    const typed = input && input.tool_name === 'Bash' && input.tool_input && input.tool_input.command;
    if (typeof typed !== 'string') return out;
    const { finalCommandOf } = require('./lane');
    const lane = (deps && deps.laneHandler) || require('./lane');
    lane.beforeCall({ input, cwd: ctx.cwd, env: ctx.env, homeDir: ctx.homeDir, finalCommand: finalCommandOf(typed, hso) }, { spawn: ctx.spawn, ...(deps && deps.laneDeps) });
  } catch { /* a lane fault never breaks a call */ }
  return out;
}

// #6630: a typed, declared test command is routed to `ct-test-run -- <command>`; a shape the hook
// cannot route is denied. A deny from any gate above wins (an outcome holding hookSpecificOutput is
// returned untouched). test-route.js is required lazily inside the try, so a load or run fault costs
// only routing, falling back to the guard normalizer. The routed command still goes through the
// guard normalizer, so the call carries one combined updatedInput and never a permissionDecision.
function withRouting(ctx, out, deps) {
  const existing = out.json && out.json.hookSpecificOutput;
  // A decision, or an input rewrite another gate already made, stands alone; an output carrying only
  // context (the read gate's hint, #6729) still routes and takes the guard rewrite beside it.
  if (existing && (existing.permissionDecision || existing.updatedInput)) return out;
  const input = ctx && ctx.input;
  if (!input || input.tool_name !== 'Bash' || !input.tool_input || typeof input.tool_input !== 'object') return withGuardRewrite(ctx, out);
  let result = null;
  try {
    const testRoute = (deps && deps.testRoute) || {};
    const routeBash = testRoute.routeBash || require('./test-route').routeBash;
    result = routeBash(ctx, testRoute.decide ? { decide: testRoute.decide } : {});
  } catch { result = null; }
  if (!result) return withGuardRewrite(ctx, out);
  if (result.action === 'refuse' && typeof result.message === 'string') {
    const deny = denyResult(result.message);
    return { ...out, exit: 0, json: { ...(out.json || {}), ...deny.json } };
  }
  if (result.action === 'route' && typeof result.command === 'string') {
    const routedInput = { ...input, tool_input: { ...input.tool_input, command: result.command } };
    const guarded = withGuardRewrite({ ...ctx, input: routedInput }, out);
    if (guarded !== out) return guarded;
    const hookSpecificOutput = { ...existing, hookEventName: 'PreToolUse', updatedInput: routedInput.tool_input };
    return { ...out, exit: 0, json: { ...(out.json || {}), hookSpecificOutput } };
  }
  return withGuardRewrite(ctx, out);
}

// #4028: an outcome with no decision in its hookSpecificOutput (no deny, no other decision)
// carries the guard normalizer's updatedInput, any systemMessage kept. Never a
// permissionDecision: the harness guard re-checks the rewritten command, and an
// `allow` here would skip the permission prompt for it. A full-path Bash call
// reaches here because bash-prefilter.js's own rewrite runs only on its skip path.
// Required lazily inside the try: a load-time fault in guard-rewrite.js must
// cost only the rewrite, never this module's load (every deny gate above).
function withGuardRewrite(ctx, out) {
  const existing = out.json && out.json.hookSpecificOutput;
  // A decision, or an input rewrite another gate already made, stands alone; an output carrying only
  // context (the read gate's hint, #6729) takes the rewrite beside it.
  if (existing && (existing.permissionDecision || existing.updatedInput)) return out;
  let hookSpecificOutput = null;
  try {
    const guardRewrite = require('./guard-rewrite');
    hookSpecificOutput = guardRewrite.guardRewriteOutput(ctx && ctx.input, guardRewrite.rewriteForGuard);
  } catch { hookSpecificOutput = null; }
  if (!hookSpecificOutput) return out;
  return { ...out, exit: 0, json: { ...(out.json || {}), hookSpecificOutput: { ...existing, ...hookSpecificOutput } } };
}

module.exports = {
  run,
  GATE_COVERAGE,
  PIPELINE_STATE_DIR,
  POLICY_FILE,
  isPipelineBookkeeping,
  isPolicyFile,
  isUntrackedOrIgnored,
  hasMaterializeCommit,
  // Exported only for its unit tests (#3974): the live-plus-archived header
  // merge is pinned directly. Its sole production caller is
  // checkBookkeepingStampsGate's claim-log branch.
  getMaterializedRecordNumbers,
  isPolicyOnlyCommit,
  POLICY_COMMIT_ALLOWLIST,
  isDeleteOnlyPush,
  DELETE_ONLY_PUSH_ALLOWLIST,
  shadowPipelineRunDir,
  checkPipelineShadowGuard,
  REVIEW_CONSOLE_HEADER,
  readConsoleCeiling,
  checkReviewConsoleAskGate,
  // Exported for post-tool-use.js's post-teardown re-anchor backstop (#703)
  // to reuse rather than reimplement — the same target-resolution logic
  // this file's own checkTeardownGate already relies on.
  teardownTargets,
  toplevel,
  checkBookkeepingStampsGate,
  checkDispatchConfigGate,
  hasLoggedPrDegrade,
  hasPrEarlyStep1LineFor,
  // The one pr-first no-PR release rule (#4344): called by checkBookkeepingStampsGate's
  // PR-stamp branch above and by bin/lib/phase-exit/phase-exit.js's prPushReleased (#4026).
  prStampReleased,
  // phase-exit.js's hasNoUpstreamYet seam.
  hasNoUpstreamYet,
  // Exported for check-pr-bookkeeping.js's phase-boundary precondition check
  // (#2472) to reuse rather than reimplement — the same integration-model
  // resolution checkBookkeepingStampsGate's own PR-stamp branch already uses.
  resolveRunPinnedIntegrationModel,
  // Exported only for its unit test (#4830): the one place the degrade memo's
  // boundary cases (age equal to the TTL, a future stamp, a non-finite or
  // non-numeric stamp) are pinned directly. Its sole production caller is
  // resolveRunPinnedIntegrationModel above.
  isFreshForgeDegradeMemo,
};
