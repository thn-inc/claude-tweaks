// bin/lib/hooks/post-tool-use.js — E2: commit breadcrumbs (log tier) + closing-keyword check (warn tier) + design-doc capture nudge (warn tier) + EnterWorktree staleness backstop (warn tier) + post-teardown re-anchor backstop (warn tier, see checkPostTeardownReanchor below) + worktree hold stamp/clear on EnterWorktree/ExitWorktree (log tier, see ./worktree-hold.js) + ad-hoc-session run-dir stamping (log tier, see stampAdHocRunDir below) + skill-invocation ledger (log tier, see ./skill-invocation.js) + AskUserQuestion ledger (log tier, see logAskUserQuestion below).
'use strict';
const fs = require('fs');
const path = require('path');
const { gitTargets, subjectLine } = require('./git-command');
const ctxLib = require('./context');
const runDirResolve = require('./run-dir-resolve');
const skillInvocation = require('./skill-invocation');
const wtDetect = require('./worktree-detect');
const holdLib = require('./worktree-hold');
// Reused, not reimplemented (#703): the same teardown-target resolution
// pre-tool-use.js's own checkTeardownGate relies on. Safe to require here —
// pre-tool-use.js never requires this file back.
const preToolUse = require('./pre-tool-use');
// These three call sites are informational (commit breadcrumbs, plugin-version
// detection), not policy decisions — every failure kind resolves to "skip this
// check" identically, so they read `.stdout` and ignore `.failure`. The
// indeterminate/definitive distinction runGit now draws matters only where a
// gate acts on the answer (worktree-detect -> pre-tool-use's worktree gate).
const { runGit, isIndeterminate } = require('./git-exec');
const { ISSUE_REF_SOURCE } = require('../issue-branch-tracking');
// Reused rather than reimplemented a third time (CLAUDE.md's don't-duplicate
// rule) — `resolveIntegrationBranch`'s fallback profile (no explicit arg,
// policy.yml then origin/HEAD) fits this file's EnterWorktree handler as-is.
const { resolveIntegrationBranch, bareIntegrationName, parseWorktreeList } = require('./worktree-reap');
// Session-scoped marker path for the non-EnterWorktree ad-hoc-run-dir rate-limit (#1333) — see
// stampAdHocRunDir below.
const { sessionTmpPath, envTmpdir } = require('../session-tmp');

// Field/record separators for recentCommits' combined --format string below.
// ASCII 0x1f/0x1e (unit/record separator) — practically never appear in a
// real commit message, and even if one somehow did, the worst case is a
// misparsed WARN-tier message, not an enforcement gap.
const FIELD_SEP = '\x1f';
const REC_SEP = '\x1e';

// Reads back a dir's `count` most recent commits at HEAD — hash, committer
// timestamp, and full message — in ONE git spawn instead of one spawn per
// field per target. A single Bash invocation can chain multiple `git
// commit` statements against the SAME dir (e.g. `git commit -m a && git
// commit --allow-empty -m b`); querying "the commit at dir X" once per
// commit-action TARGET previously always read back the same current-HEAD
// commit for every one of them, so only the last of several real commits
// was ever actually evaluated. Returns newest-first (git log's own order),
// each entry `{ hash, ts, message }` (ts null if unparseable).
function recentCommits(dir, count, env) {
  if (count <= 0) return [];
  const { stdout: out } = runGit(['log', '-n', String(count), `--format=%h${FIELD_SEP}%ct${FIELD_SEP}%B${REC_SEP}`], dir, { env });
  if (out === null) return [];
  return out
    .split(REC_SEP)
    // git inserts a newline after each formatted record; that newline lands
    // as a LEADING '\n' on every record after the first once split on
    // REC_SEP (the record's own content comes before its trailing '\n').
    .map((rec, i) => (i === 0 ? rec : rec.replace(/^\n/, '')))
    .filter((rec) => rec.length > 0)
    .map((rec) => {
      const firstSep = rec.indexOf(FIELD_SEP);
      const secondSep = rec.indexOf(FIELD_SEP, firstSep + 1);
      if (firstSep === -1 || secondSep === -1) return { hash: null, ts: null, message: rec };
      const hash = rec.slice(0, firstSep);
      const ts = Number(rec.slice(firstSep + 1, secondSep));
      const message = rec.slice(secondSep + 1);
      return { hash, ts: Number.isFinite(ts) ? ts : null, message };
    });
}

// How recent HEAD's commit timestamp must be for checkClosingKeyword to trust it
// as the outcome of the just-attempted commit, rather than a stale prior commit.
// Generous enough to absorb hook-dispatch latency and clock skew without letting a
// genuinely unrelated older commit through.
const COMMIT_FRESHNESS_WINDOW_SECONDS = 30;

// A recognized GitHub closing keyword immediately preceding a bare "#123" auto-closes
// that issue when the commit reaches the repository's default branch. Case-insensitive;
// covers every form GitHub recognizes (fix/fixes/fixed, close/closes/closed,
// resolve/resolves/resolved) — the same vocabulary bin/lib/issue-branch-tracking.js
// already exports as ISSUE_REF_SOURCE for the generated GitHub Actions workflow, reused
// here (composed with a trailing `$`) rather than hand-rolled a second time, so the two
// can never silently disagree about which keywords GitHub recognizes. The trailing `$`
// anchors this to the END of whatever substring it's tested against (see hasUnclosedRef
// below, which always tests a slice ending exactly at the current ref) — without it,
// "Fixes #100, #200" would wrongly read as closing #200 too, since "Fixes #100" sits
// inside the lookback window before #200 even though the keyword only ever applied to
// #100. GitHub requires the keyword immediately before EACH ref it closes ("Fixes #100,
// fixes #200"); a bare trailing ref after a comma is exactly the gotcha this check
// exists to catch. Deliberately no 'g' flag — this is reused across a `.test()` call per
// match below, and a global flag's stateful lastIndex would silently skip matches.
const CLOSING_KEYWORD_RE = new RegExp(ISSUE_REF_SOURCE + '$', 'i');
const BARE_ISSUE_REF_RE = /#\d+/g;

// Deliberately NOT gated on ctx.runDir, unlike the breadcrumb logic below — the
// motivating case is exactly a commit made outside any pipeline run (ad hoc fix
// work that references an issue number without going through /specify -> /build
// -> /wrap-up, where the closing-keyword carrier-commit mechanism already exists).
// Harness-wide, not code-health-specific: fires for any bare issue reference,
// including harness-health-labelled or human-filed issues.
//
// Takes `commitLists` (each dir's own recentCommits() results, built once in
// run() and shared with the breadcrumb loop, plus the commits run() matched to
// lost targets, #4303) rather than the raw target list, so each of possibly
// several commit-action targets sharing one dir is checked against its OWN
// commit instead of every target re-reading back the same current-HEAD commit.
function checkClosingKeyword(commitLists) {
  for (const commits of commitLists) {
    for (const commit of commits) {
      // Guard against a `git commit` that never actually landed — see
      // recentCommits()'s comment. If this commit isn't fresh, skip it
      // entirely rather than judging an unrelated prior commit.
      if (commit.ts === null || Math.abs(Date.now() / 1000 - commit.ts) > COMMIT_FRESHNESS_WINDOW_SECONDS) continue;
      const message = commit.message;
      if (!message) continue;
      // Group occurrences by issue number rather than testing each occurrence in
      // isolation: the same issue can legitimately appear twice in one message
      // (once bare for context, once with a proper closing keyword), and it only
      // takes ONE closing occurrence to auto-close it. Each match's own `.index`
      // (not `message.indexOf(ref)`, which always resolves to the FIRST
      // occurrence of a repeated ref) keeps repeated identical refs from all
      // being tested against the same "before" slice.
      const matches = [...message.matchAll(BARE_ISSUE_REF_RE)];
      if (matches.length === 0) continue;
      const closedRefs = new Set();
      const seenRefs = new Set();
      for (const match of matches) {
        const ref = match[0];
        seenRefs.add(ref);
        const idx = match.index;
        // Slice from the START of the message, not a fixed lookback window —
        // a fixed window (previously 20 chars) can slice off part of a longer
        // word immediately before the ref (e.g. the "un" in "unresolved"), and
        // JS regex's \b treats the truncated slice's own start as a boundary
        // even though none exists in the real message. CLOSING_KEYWORD_RE's
        // trailing `$` anchors the match to the ref at the end of this slice
        // regardless of how much leading text precedes it, so slicing from 0
        // costs nothing in correctness and removes the truncation risk
        // entirely.
        const before = message.slice(0, idx + ref.length);
        if (CLOSING_KEYWORD_RE.test(before)) closedRefs.add(ref);
      }
      const hasUnclosedRef = [...seenRefs].some((ref) => !closedRefs.has(ref));
      if (hasUnclosedRef) {
        return {
          json: {
            systemMessage:
              'claude-tweaks: this commit references an issue number without a recognized GitHub ' +
              'closing keyword (Fixes/Closes/Resolves) immediately before it — it will not auto-close ' +
              'that issue when merged. If this commit fully resolves the issue, consider rewording ' +
              '(e.g. "Fixes #123").',
          },
        };
      }
    }
  }
  return null;
}

// Deferred-subproject capture nudge (warn tier). superpowers:brainstorming
// identifies oversized requests and defers all but the first sub-project to
// "later" with no durable tracking — they live only in conversation memory
// and are lost on /clear. This fires whenever a brainstorming design doc is
// written, unconditionally: it does not try to parse whether decomposition
// actually happened (unreliable prose classification), same "cheap false
// positive, no smart detection" precedent checkClosingKeyword sets above.
// Matching on the Write call itself (not "new file only") also means this
// re-fires if Step 7's self-review later revises the same design doc.
const DESIGN_DOC_PATH_RE = /(^|\/)docs\/superpowers\/specs\/[^/]+-design\.md$/;

function checkDesignDocWrite(ctx) {
  if (ctx.input.tool_name !== 'Write') return null;
  const filePath = ctx.input.tool_input && ctx.input.tool_input.file_path;
  if (typeof filePath !== 'string' || !DESIGN_DOC_PATH_RE.test(filePath)) return null;
  return {
    json: {
      systemMessage:
        'claude-tweaks: a design doc was just written under docs/superpowers/specs/. If ' +
        'brainstorming identified other independent sub-projects and deferred them to focus ' +
        'on this one, capture each deferred sub-project now via /claude-tweaks:capture — they ' +
        "aren't tracked anywhere else, and will be lost once this conversation clears.",
    },
  };
}

// EnterWorktree staleness backstop (#307, warn tier). `skills/_shared/
// worktree-setup.md`'s "Post-creation catch-up" section is the canonical
// fetch+merge procedure every worktree-creation call site is supposed to
// cite. This is the mechanical backstop for a future call site that forgets
// to: if a freshly-created worktree is already behind the resolved
// integration branch's `origin/{branch}`, warn — the catch-up itself stays
// agent/skill-driven (this hook only warns, per #307's Non-Goals; it never
// fetches+merges on the caller's behalf).
const WORKTREE_FETCH_TIMEOUT_MS = 20000; // network-bound; longer than git-exec's local-op default budget

// The EnterWorktree tool result's shape, observed directly from real
// transcripts (this plugin does not own or version-pin it — see this file's
// header contract and #307's Gotchas):
//   "Created worktree at <path> on branch <branch>. ..."   (new worktree)
//   "Entered worktree at <path> on branch <branch>. ..."   (existing worktree)
// A frozen-fixture concern, not a live-output one — tests below exercise this
// against literal strings, never a real invocation of the tool itself.
const ENTER_WORKTREE_PATH_RE = /(?:Created|Entered) worktree at (.+?) on branch\b/;

// `tool_response` shapes seen across this plugin's hook consumers vary (a
// bare string, `{content: string}`, or an Anthropic-style content-block
// array) — none of them are a contract this file owns, so all three are
// handled rather than assuming one.
function extractToolResponseText(toolResponse) {
  if (typeof toolResponse === 'string') return toolResponse;
  if (!toolResponse || typeof toolResponse !== 'object') return null;
  if (typeof toolResponse.content === 'string') return toolResponse.content;
  if (Array.isArray(toolResponse.content)) {
    const block = toolResponse.content.find((b) => b && typeof b.text === 'string');
    if (block) return block.text;
  }
  return null;
}

// Resolves the worktree path EnterWorktree just created/entered. Primary
// path: parse it straight out of the tool result (see ENTER_WORKTREE_PATH_RE
// above). Fallback, per #307's Deliverables — the tool result did not expose
// it in a recognized shape: `git worktree list --porcelain` (parsed via
// worktree-reap.js's own parser, not a second copy) and take the entry
// matching the session's own tracked cwd. This is deliberately a single
// snapshot, not a genuine before/after diff — no PreToolUse companion for
// EnterWorktree exists to capture a "before" list — but it is equivalent for
// this purpose: the entry matching the caller's OWN cwd is definitionally the
// one EnterWorktree just switched this session into.
// The porcelain-based lookup half of resolveCreatedWorktreePath below, split out (#1333) so a
// non-EnterWorktree caller (stampAdHocRunDir's widened trigger) can reuse this exact lookup
// without going through the EnterWorktree-tool-response-text fast path first — there is no
// tool_response shaped like an EnterWorktree result to parse for any other tool name, so that
// fast path would only ever waste a regex test for those callers, never actually match.
// Returns `{ path, isMain }` — `isMain` is true for the entry `git worktree list` always lists
// first (the primary/main checkout, per git's own porcelain output convention) — or null when
// `ctx.cwd` doesn't resolve to a listed worktree at all (not a git repo, or the `git worktree
// list` call itself failed). Delegates to context.js's `listedWorktreeForCwd`, which matches through
// worktree-reap.js's `findWorktreeEntry`, so a win32 forward-slash porcelain path matches a
// backslash cwd (#3811).
function resolveWorktreePathViaPorcelain(ctx, deps = {}) {
  ctxLib.requireEnv(ctx);
  return ctxLib.listedWorktreeForCwd(ctx.cwd, { env: ctx.env, ...deps });
}

function resolveCreatedWorktreePath(ctx) {
  const text = extractToolResponseText(ctx.input.tool_response);
  if (text) {
    const m = ENTER_WORKTREE_PATH_RE.exec(text);
    if (m) return m[1];
  }
  const viaPorcelain = resolveWorktreePathViaPorcelain(ctx);
  return viaPorcelain ? viaPorcelain.path : null;
}

// Ad-hoc-session run-dir stamping (#500, log-tier bookkeeping only — never
// surfaces a message to the operator). An ad-hoc worktree dev session (one
// that implements a change directly at the user's request, outside any
// /claude-tweaks:build or /claude-tweaks:flow pipeline) has no run dir until
// /claude-tweaks:wrap-up eventually creates one for its own reflect pass —
// so any wd-deny/gate-denial/contract-violation/ask-user-question incurred
// BEFORE that point has nowhere to log to (appendEvent no-ops without a
// runDir: bin/lib/hooks/context.js's `path.join(runDir, ...)` throws on a
// null runDir, caught by its own best-effort try/catch). Stamping a
// lightweight run dir here, at EnterWorktree time, closes that gap:
// appendEvent starts working from the very next hook call in this session.
// skills/reflect/full-mode.md's Friction Lens documents the read side.
//
// Fires only when this session owns NO run dir yet — `ctx.ownedRun` is null
// or only resolveRun's 'fallback' GUESS (an unowned run that is routinely a
// sibling session's; trusting it is what left #2783's ad-hoc sessions with no
// dir at all). A session that genuinely owns one (`PIPELINE_RUN_DIR`, or an
// earlier `record-worktree` stamp) is left alone. When a formal skill later
// stamps its own run dir for this session, resolveRun's session arm prefers
// it over this ad-hoc dir once that formal run is bound to the caller's own
// worktree (classifyOwnership 'mine') — an older formal run whose binding is
// merely unprovable never displaces the ad-hoc dir (#2783 — /flow mints its
// dir before EnterWorktree, so the ad-hoc dir sorts newer). The ad-hoc dir is
// left behind; the Friction Lens's read side (friction-events.js) finds it
// again by `worktree` path or by owning session id.
//
// Trigger (#1333): fires either on an `EnterWorktree` call (the original path, unchanged) OR
// the first time this session's `ctx.cwd` is observed resolving to a worktree entry that isn't
// the main checkout, per `resolveWorktreePathViaPorcelain` above — covering a worktree created
// by a tool other than claude-tweaks' own `EnterWorktree` (another plugin's worktree-management
// skill, or a raw `git worktree add` run directly), which never fires `EnterWorktree` and so
// never reached this function at all before. The non-EnterWorktree path is rate-limited to at
// most once per session via a session-scoped marker file (`ADHOC_WORKTREE_CHECKED_MARKER`
// below) — this hook fires on every `PostToolUse` event across every session in the harness, so
// running `git worktree list` unconditionally on every call would be a real perf cost.
const ADHOC_WORKTREE_CHECKED_MARKER = 'adhoc-worktree-checked';

function stampAdHocRunDir(ctx) {
  if (ctxLib.isTrustedOwnedRun(ctx.ownedRun)) return; // this session genuinely owns a run dir — a 'fallback' guess does not count (#2783)
  const sessionId = ctx.input.session_id;
  if (typeof sessionId !== 'string' || !sessionId) return; // no identity to stamp ownership against
  const isEnterWorktree = ctx.input.tool_name === 'EnterWorktree';
  try {
    let worktreePath;
    if (isEnterWorktree) {
      worktreePath = resolveCreatedWorktreePath(ctx);
    } else {
      const markerPath = sessionTmpPath(sessionId, ADHOC_WORKTREE_CHECKED_MARKER, { tmpdir: envTmpdir(ctx.env) });
      if (markerPath && fs.existsSync(markerPath)) return; // already checked (or ruled out) this session — skip the git call entirely
      // #1864: the porcelain lookup shells out `git -C ctx.cwd worktree list --porcelain`,
      // which is guaranteed to fail when ctx.cwd no longer exists on disk — the shape produced
      // by an ExitWorktree(remove) event, whose PostToolUse fires against the just-deleted
      // worktree directory. That failure means the lookup itself never ran, not that it ran and
      // definitively found nothing — so it must NOT be treated the same as a real "checked,
      // found nothing" outcome. Skip the lookup and the marker write in that case: a later
      // worktree (e.g. a raw `git worktree add` in the same session, bypassing EnterWorktree)
      // still gets a fresh, real check instead of being silently skipped forever by a marker
      // written against a check that never actually ran.
      if (typeof ctx.cwd === 'string' && ctx.cwd && !fs.existsSync(ctx.cwd)) return;
      const viaPorcelain = resolveWorktreePathViaPorcelain(ctx);
      // Record "checked" regardless of outcome — best-effort: a write failure here just costs
      // this session the rate-limit next call, never a correctness issue (the ctx.ownedRun.dir
      // guard above still prevents a double-stamp once this path succeeds once).
      if (markerPath) { try { fs.writeFileSync(markerPath, ''); } catch { /* best-effort */ } }
      worktreePath = (viaPorcelain && !viaPorcelain.isMain) ? viaPorcelain.path : null;
    }
    if (!worktreePath) return;
    // Deliberately NOT process.env — a stray PIPELINE_RUN_DIR left over from
    // an unrelated earlier command in this shell must never redirect this
    // stamp onto someone else's run dir.
    const result = runDirResolve.resolve({ cwd: ctx.cwd, env: {}, create: true, standalone: 'adhoc' });
    if (!result.ok) return;
    // Review finding (#500): a same-second sibling session minting against the
    // same worktree collides on this dir name (second-granularity timestamp).
    // Never let this stamp clobber a DIFFERENT session's already-written
    // ownership — writeRunState's patch-wins-on-conflict merge would otherwise
    // silently reassign the dir mid-session.
    const existing = ctxLib.readRunState(result.path);
    if (existing && typeof existing.sessionId === 'string' && existing.sessionId && existing.sessionId !== sessionId) return;
    const todaysPatch = { worktree: path.resolve(worktreePath), status: 'active', sessionId, ...ctxLib.ownerPidPatch(ctx.env) };
    const written = ctxLib.writeRunState(result.path, ctxLib.patchWithOwnerBlock(todaysPatch, sessionId, { env: ctx.env }), { env: ctx.env });
    if (!written) {
      // writeRunState failed (I/O error). The mint above already touched
      // decisions.md, which isUnadoptedMint (context.js) treats as evidence
      // this dir was "adopted" — so leaving it behind with no run-state.json
      // would sit as a mis-attributable "unowned" fallback candidate for a
      // totally different session (the #721 cross-contamination shape).
      // Best-effort: remove the mint rather than leave that trap behind.
      ctxLib.rollbackMint(result.path);
    }
  } catch { /* never break a session over bookkeeping */ }
}

// Shared writer for the two breadcrumbs below: a 'fallback' ownedRun is a
// guessed, unrelated run (#2783), so it never receives an event (#4284). An
// absent attribution stays trusted, per ctxLib.isTrustedOwnedRun.
function appendOwnedRunEvent(ctx, type, data) {
  if (!ctxLib.isTrustedOwnedRun(ctx.ownedRun)) return;
  ctxLib.appendEvent(ctx.ownedRun.dir, type, data, ctx.ownedRun.attribution);
}

// Log-tier breadcrumb, gated on ctx.ownedRun.dir exactly like the commit
// breadcrumbs in run() below — never a durable trace when no run dir
// resolves. `result` distinguishes "checked, clean" from "checked, stale"
// from "check didn't run" (fetch/rev-list failure) — the acceptance
// criterion this exists for is a reader of events.jsonl being able to tell
// those three apart, not just "clean" from "everything else".
function logWorktreeStalenessEvent(ctx, data) {
  appendOwnedRunEvent(ctx, 'worktree-staleness', data);
}

// Windows `core.longpaths` proactive nudge (#1782, warn tier). `_shared/
// worktree-setup.md`'s Post-creation catch-up documents the `Filename too
// long` failure mode and its `core.longpaths` fix reactively, i.e. only
// after a fetch/merge has already failed that way. This hook nudges
// proactively, right after worktree creation — win32 only, since neither the
// setting nor the failure mode exists on any other platform, and this hook
// fires on every PostToolUse event across every session in the harness, so a
// `git config` spawn on a non-Windows platform would be pure waste for a
// check that is meaningless there. Warn only, matching the sibling
// staleness check's own #307 Non-Goals: this hook never sets the config
// itself, only reads it and reports.
function logWindowsLongpathsEvent(ctx, data) {
  appendOwnedRunEvent(ctx, 'windows-longpaths', data);
}

function checkWindowsLongpaths(ctx) {
  if (ctx.input.tool_name !== 'EnterWorktree') return null;
  const platform = ctx.platform || process.platform;
  if (platform !== 'win32') return null;
  try {
    const worktreePath = resolveCreatedWorktreePath(ctx);
    if (!worktreePath) return null; // couldn't resolve where we landed — nothing to check, fail open

    // Read-only: `--get` never writes. A non-zero exit (key unset) and an
    // explicit `false` are both treated as "not enabled" — only a literal
    // `true` skips the nudge.
    const result = runGit(['config', '--get', 'core.longpaths'], worktreePath, { env: ctx.env });
    // An unset key is a definitive answer from git itself (`config --get`
    // exits 1 with no output) — classified 'git-error', not indeterminate.
    // Only a real check failure (timeout/spawn/no-git — the question was
    // never actually answered) skips the "not enabled" assertion; a
    // definitive non-'true' answer still falls through to the 'unset'
    // branch below, unchanged.
    if (isIndeterminate(result.failure)) {
      logWindowsLongpathsEvent(ctx, { worktree: worktreePath, result: 'check-failed', reason: result.failure });
      return null;
    }
    if (result.stdout === 'true') {
      logWindowsLongpathsEvent(ctx, { worktree: worktreePath, result: 'enabled' });
      return null;
    }

    logWindowsLongpathsEvent(ctx, { worktree: worktreePath, result: 'unset', value: result.stdout });
    return {
      json: {
        systemMessage:
          'claude-tweaks: core.longpaths is not enabled on this Windows checkout. A fetch/merge ' +
          'against a deeply nested pipeline path (.claude-tweaks/pipelines/**/spec-*/work/*.md) can ' +
          'fail with "Filename too long" — see skills/_shared/worktree-setup.md\'s Post-creation ' +
          'catch-up ("Windows: `Filename too long`") for the fix (`git config core.longpaths true`) ' +
          'and the recovery steps if a merge already failed this way.',
      },
    };
  } catch {
    return null; // never break a session over a nudge
  }
}

function checkWorktreeStaleness(ctx) {
  if (ctx.input.tool_name !== 'EnterWorktree') return null;
  try {
    const worktreePath = resolveCreatedWorktreePath(ctx);
    if (!worktreePath) return null; // couldn't resolve where we landed — nothing to check, fail open
    // #1688: resolveIntegrationBranch's policy-configured path can now return
    // an `origin/{name}` remote-tracking ref instead of a bare branch name
    // (preferRemoteTrackingRef, worktree-reap.js). This check needs a bare
    // name — `branch` is both the remote-side fetch target below (a remote
    // has no `origin/`-prefixed branches of its own) and re-prefixed with
    // `origin/` again for the rev-list comparison — so normalize immediately.
    const branch = bareIntegrationName(resolveIntegrationBranch(worktreePath, undefined, { env: ctx.env }));
    if (!branch) return null; // no integration branch resolved — nothing to compare against

    // `--` guards against argument injection: `branch` traces back to
    // policy.yml's hand-editable `integration-branch:` value (parsed by a
    // permissive regex that doesn't reject a leading `-`), and a bare
    // positional git arg starting with `-` is parsed as a flag rather than a
    // refspec — e.g. `--upload-pack=<cmd>` runs `<cmd>` as a subprocess over
    // ssh/file transports (verified: inert over this repo's https origin,
    // which warns and ignores it, but not every consumer of this plugin uses
    // https remotes). `--` forces everything after it to be read as a
    // positional refspec regardless of leading characters.
    const fetch = runGit(['fetch', 'origin', '--', branch], worktreePath, { timeoutMs: WORKTREE_FETCH_TIMEOUT_MS, env: ctx.env });
    if (fetch.failure) {
      logWorktreeStalenessEvent(ctx, { worktree: worktreePath, branch, result: 'check-failed', reason: fetch.failure });
      return null;
    }

    const revList = runGit(['rev-list', '--count', `HEAD..origin/${branch}`], worktreePath, { env: ctx.env });
    if (revList.failure || revList.stdout === null) {
      logWorktreeStalenessEvent(ctx, {
        worktree: worktreePath, branch, result: 'check-failed', reason: revList.failure || 'unparseable-count',
      });
      return null;
    }
    const behind = Number(revList.stdout.trim());
    if (!Number.isFinite(behind)) {
      // rev-list exited 0 but produced non-numeric stdout — a check that
      // didn't run, not a clean result. Logged distinctly per this section's
      // own "checked, clean" vs "check didn't run" acceptance criterion.
      logWorktreeStalenessEvent(ctx, { worktree: worktreePath, branch, result: 'check-failed', reason: 'unparseable-count' });
      return null;
    }
    if (behind <= 0) {
      logWorktreeStalenessEvent(ctx, { worktree: worktreePath, branch, result: 'clean', behind: 0 });
      return null;
    }

    logWorktreeStalenessEvent(ctx, { worktree: worktreePath, branch, result: 'stale', behind });
    return {
      json: {
        systemMessage:
          `claude-tweaks: this worktree is already ${behind} commit${behind === 1 ? '' : 's'} behind ` +
          `origin/${branch}. Run skills/_shared/worktree-setup.md's Post-creation catch-up ` +
          '(git fetch + merge) before building on stale ground.',
      },
    };
  } catch {
    return null; // never break a session over a nudge
  }
}

// Post-teardown re-anchor backstop (#703, warn tier). This repo's hooks own
// no code that sets or clears the harness's native worktree-isolation pin
// (confirmed by grep — see #703's own body) — PreToolUse can only allow/deny/
// warn a call before it runs, and PostToolUse can only log or warn after one
// completes. The realistic remediation is therefore instructional, mirroring
// the EnterWorktree staleness backstop immediately above (same warn-tier
// `systemMessage` shape, same "react to a completed harness-native tool call"
// posture) rather than SessionStart's `additionalContext` inform tier, which
// is reserved for session bootstrap (docs/hooks.md's tiered-posture line).
//
// Fires once a teardown this repo's own PreToolUse gate did NOT deny has
// actually happened: `ExitWorktree` (`action: 'remove'`), or the sanctioned
// Bash `git worktree remove` shape (`checkTeardownGate`'s own-cwd deny in
// pre-tool-use.js already blocks the dangerous same-cwd case at PreToolUse —
// a denied call never reaches PostToolUse, so any target resolved here
// already ran).
//
// `teardownTargets`'s Bash-parsing branch is reused as-is for the Bash case
// (pure command-string parsing — never needs the *removed* directory itself
// to exist, only the calling shell's still-live cwd). The `ExitWorktree`
// branch is NOT reused: `teardownTargets` resolves that case via
// `toplevel(ctx.cwd)`, a `git rev-parse` subprocess spawned FROM the target
// directory — correct at PreToolUse time (checkTeardownGate's own use),
// where the removal hasn't happened yet, but by PostToolUse time it already
// has, so that spawn fails against a now-deleted cwd and `teardownTargets`
// silently resolves no target. Reusing it verbatim here would make this
// backstop never fire for the exact tool call it exists to react to, so the
// `ExitWorktree` case uses `ctx.cwd` directly instead (the removed worktree,
// or a path under it, at call time) rather than re-resolving its toplevel.
function checkPostTeardownReanchor(ctx) {
  const toolName = ctx.input && ctx.input.tool_name;
  if (toolName !== 'ExitWorktree' && toolName !== 'Bash') return null;
  try {
    let targetPath;
    if (toolName === 'ExitWorktree') {
      const toolInput = ctx.input && ctx.input.tool_input;
      if (!toolInput || toolInput.action !== 'remove') return null;
      targetPath = ctx.cwd || null;
      if (!targetPath) return null;
    } else {
      const targets = preToolUse.teardownTargets(ctx);
      if (!targets.length) return null;
      targetPath = targets[0].path;
    }
    // mainCheckoutRoot walks up from the nearest still-EXISTING ancestor
    // directory looking for `.git` — it never re-derives the answer via a
    // `git` subprocess run FROM the just-removed path, so (unlike
    // `toplevel()` above) it still resolves correctly even though that exact
    // directory is now gone. Fails closed to null (skip silently) rather
    // than guessing when the walk-up can't find a `.git` at all.
    const runRoot = wtDetect.mainCheckoutRoot(ctx.cwd);
    const reanchor = runRoot
      ? `Re-anchor there (\`cd ${runRoot}\`) before issuing any further git-dependent command.`
      : 'Re-anchor to this project\'s main checkout before issuing any further git-dependent command ' +
        '— its path could not be auto-resolved from here.';
    return {
      json: {
        systemMessage:
          `claude-tweaks: the worktree at ${targetPath} was just torn down. This plugin's hooks ` +
          'cannot clear the harness\'s own worktree-isolation pin, so if this session was standing in ' +
          'that worktree, further git-dependent commands may still be refused as "isolated in the ' +
          `worktree ..." even though it no longer exists. ${reanchor}`,
      },
    };
  } catch {
    return null; // never break a session over a nudge
  }
}

// Log-tier breadcrumb, gated on ctx.ownedRun.dir exactly like
// logWorktreeStalenessEvent above — the AskUserQuestion analogue. One event
// per tool call (not per question): AskUserQuestionInput allows 1-4
// questions per call.
//
// What's logged as `questions` (header/question/options) comes straight from
// `tool_input` — reliable, SDK-typed. What's logged as `response` does NOT
// come from the SDK's structured `AskUserQuestionOutput` shape
// (`{questions, answers}`) an earlier version of this function assumed —
// real captured transcripts (see docs/reference/agent-sdk-payload-notes.md's
// "AskUserQuestion input/output shapes" section's Correction) show
// `tool_response` for this tool is always a plain natural-language string
// (e.g. `Your questions have been answered: "..."="...". You can now
// continue with these answers in mind.`) with a varying prefix/suffix, and
// the embedded question text can contain unescaped nested double quotes —
// not safely regex-parseable into a structured per-question answer map. So
// there is no per-question `answer` field; instead ONE raw `response` string
// for the whole event, extracted via this file's own `extractToolResponseText`
// (reused, not reimplemented — see that function's header comment, which
// already documents this exact class of `tool_response`-shape problem for
// other tools). Never throws — a malformed tool_input/tool_response degrades
// to an empty questions array and/or a null response rather than breaking the
// session, per CLAUDE.md's Hooks section ("Never break a session").
function logAskUserQuestion(ctx) {
  const ownedRun = ctx.ownedRun || {};
  if (!ownedRun.dir) return {};
  try {
    const posed = (ctx.input.tool_input && Array.isArray(ctx.input.tool_input.questions))
      ? ctx.input.tool_input.questions
      : [];
    const questions = posed.map((q) => ({
      header: (q && typeof q.header === 'string') ? q.header : null,
      question: (q && typeof q.question === 'string') ? q.question : null,
      options: (q && Array.isArray(q.options))
        ? q.options.map((o) => (o && typeof o.label === 'string') ? o.label : null)
        : [],
    }));
    const response = extractToolResponseText(ctx.input.tool_response);
    // tool_use_id is a hook-envelope field the transcript cannot confirm: null when absent (#5556).
    const toolUseId = typeof ctx.input.tool_use_id === 'string' ? ctx.input.tool_use_id : null;
    ctxLib.appendEvent(ownedRun.dir, 'ask-user-question', { questions, response, toolUseId }, ownedRun.attribution);
  } catch {
    /* best-effort — never break the session over a log-tier event */
  }
  return {};
}

function run(ctx) {
  ctxLib.requireEnv(ctx);
  if (ctx.input.tool_name === 'Skill') return skillInvocation.run(ctx);
  if (ctx.input.tool_name === 'AskUserQuestion') return logAskUserQuestion(ctx);

  // #6858: the lane ends the call's marker and nominates a slow call before the git work, in its own try; lane.js is required lazily.
  if (ctx.input.tool_name === 'Bash') {
    try { require('./lane').afterCall({ input: ctx.input, cwd: ctx.cwd, env: ctx.env, homeDir: ctx.homeDir }, { spawn: ctx.spawn }); } catch { /* a lane fault never breaks a call */ }
  }
  const command = ctx.input.tool_name === 'Bash' ? (ctx.input.tool_input && ctx.input.tool_input.command) : null;
  const hasCommand = typeof command === 'string' && !!command;
  // Computed once and shared below — the breadcrumb loop and the
  // closing-keyword check both need the same command/cwd's git targets.
  const resolved = hasCommand ? gitTargets(command, ctx.cwd) : [];
  // #4303: a git command the scanner resolved from a cwd it lost (`lost: true`, past
  // git-command.js's CWD_SET_CAP) ran in a repo the walk does not know, and its `dir` is only the
  // walk's start. Its commit is looked for in every candidate repo instead: that start, the main
  // checkout pre-tool-use's walk collapses onto, the main checkout of each of the command's readings
  // (the targets marked `reading`: base d9aa6b82d's own reading of the command, git-command.js's
  // BASE_VIEW), and each worktree `git worktree list` gives for those (the lost cwd may have been
  // any of them). A reading is a candidate, never a commit target of its own. None is invented:
  // each is a real checkout, and only a fresh commit in one counts (lostCommitFor,
  // checkClosingKeyword).
  const targets = resolved.filter((t) => !t.reading);
  const readingDirs = resolved.filter((t) => t.reading).map((t) => t.dir);
  const checkoutsByMain = new Map();
  const checkoutsOf = (main) => {
    if (!checkoutsByMain.has(main)) {
      const listed = runGit(['worktree', 'list', '--porcelain'], main, { env: ctx.env }).stdout;
      checkoutsByMain.set(main, [main, ...parseWorktreeList(listed).filter((e) => !e.bare && !e.prunable).map((e) => e.path)]);
    }
    return checkoutsByMain.get(main);
  };
  const mainOf = new Map();
  const mainCheckoutOf = (d) => {
    if (!mainOf.has(d)) mainOf.set(d, wtDetect.mainCheckoutRoot(d));
    return mainOf.get(d);
  };
  const candidateDirs = (t) => {
    if (!t.lost) return [t.dir];
    const mains = new Set([ctx.cwd || t.dir, ...readingDirs].map(mainCheckoutOf).filter(Boolean));
    return [...new Set([t.dir, ...[...mains].flatMap(checkoutsOf)].map((d) => path.resolve(d)))];
  };

  // Fetch each dir's own N most recent commits ONCE per dir (a single git
  // spawn returns hash + timestamp + message together), shared by both the
  // breadcrumb loop and the closing-keyword check below. N = how many
  // commit-action targets this command has for that dir, so a compound
  // command chaining multiple `git commit` statements against the same dir
  // gets each of its own real commits back, not the same current-HEAD
  // commit read N times. Oldest-first, to line up with `targets`' own
  // left-to-right command order (git log itself returns newest-first).
  // A lost target (#4303) has no dir of its own, so it adds to no count here.
  const commitCountByDir = new Map();
  for (const t of targets) {
    if (t.action !== 'commit' || t.lost) continue;
    commitCountByDir.set(t.dir, (commitCountByDir.get(t.dir) || 0) + 1);
  }
  const recentByDir = new Map();
  for (const [dir, count] of commitCountByDir) recentByDir.set(dir, recentCommits(dir, count, ctx.env).reverse());
  const dirCursor = new Map();
  function nextCommitFor(dir) {
    const list = recentByDir.get(dir) || [];
    const idx = dirCursor.get(dir) || 0;
    dirCursor.set(dir, idx + 1);
    return idx < list.length ? list[idx] : null;
  }
  // #4303: the commit a lost commit target made. Each candidate offers its fresh commits (inside
  // COMMIT_FRESHNESS_WINDOW_SECONDS) that no other target's commit list above already holds, read
  // once per candidate, and the target takes the one whose subject is its own message's (the
  // scanner's `subject`, from the command's `-m` text; any fresh one when the command's text gives
  // none): the oldest such in each candidate, when the candidates offer exactly one. Otherwise (the
  // commit did not land, a fresh commit has another subject, or two checkouts offer one) the target
  // has no commit (null): the closing-keyword check judges none for it and it leaves no breadcrumb,
  // since which commit is this command's own is unknowable, and no warning beats one about another
  // session's commit.
  const lostCommitFor = new Map();
  const judgedLostCommits = [];
  const lostCommitTargets = targets.filter((t) => t.action === 'commit' && t.lost);
  if (lostCommitTargets.length) {
    const held = new Set();
    for (const list of recentByDir.values()) for (const c of list) if (c.hash) held.add(c.hash);
    const isFresh = (c) => c.ts !== null && Math.abs(Date.now() / 1000 - c.ts) <= COMMIT_FRESHNESS_WINDOW_SECONDS;
    const offers = new Map();
    const offerOf = (dir) => {
      if (!offers.has(dir)) {
        const recent = recentCommits(dir, (commitCountByDir.get(dir) || 0) + lostCommitTargets.length, ctx.env);
        offers.set(dir, recent.filter((c) => c.hash && isFresh(c) && !held.has(c.hash)).reverse());
      }
      return offers.get(dir);
    };
    const taken = new Set();
    for (const t of lostCommitTargets) {
      const found = new Map(); // hash -> { dir, commit }
      // With no readable message (`-F`, an editor, a variable) any fresh commit is a match, so only a
      // lone one is taken.
      const matches = (c) => !taken.has(c.hash) && (typeof t.subject !== 'string' || subjectLine(c.message) === t.subject);
      for (const dir of candidateDirs(t)) {
        const commit = offerOf(dir).find(matches);
        // Two candidates can be one checkout (the start a subdirectory of it): one commit offered is one.
        if (commit && !found.has(commit.hash)) found.set(commit.hash, { dir, commit });
      }
      if (found.size === 1) {
        const [match] = found.values();
        taken.add(match.commit.hash);
        lostCommitFor.set(t, match);
        judgedLostCommits.push(match.commit);
      } else {
        lostCommitFor.set(t, null);
      }
    }
  }
  // #2553: a 'push' target carries no per-call commit of its own (unlike
  // 'commit', which advances through nextCommitFor above) — it pushes
  // whatever the dir's branch currently has at HEAD. Resolving that same HEAD
  // hash here (once per distinct push dir, cached) gives the push breadcrumb
  // a real `hash` to dedupe on below, instead of always logging `undefined`.
  const pushHeadByDir = new Map();
  function headHashFor(dir) {
    if (!pushHeadByDir.has(dir)) {
      const head = recentCommits(dir, 1, ctx.env);
      pushHeadByDir.set(dir, head.length ? head[0].hash : null);
    }
    return pushHeadByDir.get(dir);
  }

  // E2: commit breadcrumbs (log tier) — scoped to a run this session may write
  // to, NOT ctx.runDir (#62). This is the breadcrumb that was reported
  // cross-contaminating: a run's events.jsonl accumulating commits from
  // completely unrelated worktrees, three of them in one reported case. Under a
  // guessed attribution the line is tagged so it stays filterable rather than
  // reading as this run's own work.
  const ownedRun = ctx.ownedRun || {};
  if (ownedRun.dir && hasCommand) {
    // #2553: dedupe on the tuple (action, hash, dir) so a commit/push that's
    // already recorded in this run's events.jsonl (a repeated breadcrumb from
    // an earlier PostToolUse firing for the same real git action) is never
    // logged twice. Seeded from the file's own prior 'commit'-typed events,
    // then grown in-memory as this loop appends its own — so two targets in
    // ONE compound command that resolve to the identical tuple dedupe against
    // each other too, not just against history. A `hash` of `null`/`undefined`
    // (lookup failed) never dedupes — only a real, resolved hash does, so a
    // run that can't determine a commit's hash still gets every breadcrumb
    // logged rather than silently collapsing unrelated unresolved events.
    const existingLines = ctxLib.readEventLines(ownedRun.dir) || [];
    const seen = new Set();
    for (const ev of existingLines) {
      if (!ev || ev.type !== 'commit' || !ev.hash) continue;
      seen.add(`${ev.action}\u0000${ev.hash}\u0000${ev.dir}`);
    }
    for (const target of targets) {
      const lostCommit = lostCommitFor.get(target);
      if (lostCommit === null) continue; // #4303: a lost commit with no commit of its own logs nothing
      const dir = lostCommit ? lostCommit.dir : target.dir;
      let commit = null;
      if (lostCommit) commit = lostCommit.commit;
      else if (target.action === 'commit') commit = nextCommitFor(dir);
      const hash = commit ? commit.hash : (target.action === 'push' ? headHashFor(dir) : null);
      if (hash) {
        const key = `${target.action}\u0000${hash}\u0000${dir}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      ctxLib.appendEvent(ownedRun.dir, 'commit', {
        action: target.action,
        dir,
        hash: hash || undefined,
      }, ownedRun.attribution);
    }
  }

  // Closing-keyword check (warn tier) — deliberately NOT gated on ctx.runDir.
  if (hasCommand) {
    const warning = checkClosingKeyword([...recentByDir.values(), judgedLostCommits]);
    if (warning) return warning;
  }

  // Deferred-subproject capture nudge (warn tier) — deliberately NOT gated on ctx.runDir.
  const designDocNudge = checkDesignDocWrite(ctx);
  if (designDocNudge) return designDocNudge;

  // Worktree hold (#4960, log tier): record that this session now stands in the entered
  // worktree (or has left it) so the reapers skip it. No early return lies between here and
  // the run-dir stamp below, and the only earlier returns (closing-keyword, design-doc) fire
  // on Bash/Write calls, so an EnterWorktree/ExitWorktree call always reaches it; it also runs
  // ahead of the later nudges that return. Never changes this hook's answer.
  try {
    const holdOutcome = holdLib.syncHoldForToolUse(ctx.input, {
      cwd: ctx.cwd, env: ctx.env, ownerBlock: ctxLib.ownerBlock, resolveEnteredPath: () => resolveCreatedWorktreePath(ctx),
    });
    // A failed write leaves the session standing in the worktree unheld: leave a trace (owned run only).
    const ownedRun = ctx.ownedRun || {};
    if (holdOutcome === 'failed' && ownedRun.dir) {
      ctxLib.appendEvent(ownedRun.dir, 'worktree-hold-failed', { tool: ctx.input.tool_name }, ownedRun.attribution);
    }
  } catch { /* log tier: never break a session */ }

  // Ad-hoc-session run-dir stamping (log tier, side effect only — no
  // message). Runs before the staleness check below so a formal pipeline's
  // own record-worktree call (should one race this same EnterWorktree
  // event some other way) is never shadowed; in practice the two never
  // compete, since stampAdHocRunDir no-ops the instant ctx.ownedRun.dir is
  // already set.
  stampAdHocRunDir(ctx);

  // Windows core.longpaths proactive nudge (#1782, warn tier) — before the
  // staleness fetch below, win32 only; non-Windows sessions pay nothing.
  const longpathsNudge = checkWindowsLongpaths(ctx);
  if (longpathsNudge) return longpathsNudge;

  // EnterWorktree staleness backstop (warn tier) — deliberately NOT gated on
  // ctx.runDir (matches this file's other nudges); its own log-tier
  // breadcrumb (inside checkWorktreeStaleness) IS gated on ctx.ownedRun.dir.
  const worktreeStalenessNudge = checkWorktreeStaleness(ctx);
  if (worktreeStalenessNudge) return worktreeStalenessNudge;

  // Post-teardown re-anchor backstop (#703, warn tier) — deliberately NOT
  // gated on ctx.runDir, matching every other nudge in this file.
  const postTeardownNudge = checkPostTeardownReanchor(ctx);
  if (postTeardownNudge) return postTeardownNudge;

  return {};
}

module.exports = { run, resolveWorktreePathViaPorcelain };
