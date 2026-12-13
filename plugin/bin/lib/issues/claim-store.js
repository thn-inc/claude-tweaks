// bin/lib/issues/claim-store.js
// The one write-path implementation for the claims-registry blob store
// (`claims/issue-{n}.json` on `CLAIMS_BRANCH` — see `_shared/issue-claims.md`
// "The lock"). `readClaimBlob`/`writeClaimBlob` try a **git compare-and-swap**
// first (`./claims-git-cas.js` — fetch the branch tip, commit the blob on
// it, push with `--force-with-lease`), falling back to the contents-API PUT
// implementation below only when git-CAS fails for a transport reason (no
// git push credential — an MCP-only sandbox, for instance) or a secondary
// rate limit (#787's amendment: the contents-API claim writes were the
// fleet's most-contended endpoint; git-protocol operations cost zero API
// budget). Both the claim-side preflight CLI and
// `bin/lib/reconcile/release-merged.js`'s release path delegate their I/O
// here so there is exactly one code path performing this keyspace's writes,
// instead of multiple implementations drifting apart. `ensureClaimsBranch`
// below is the one bootstrap that creates the branch itself when a remote has
// none (#4495).
//
// The `deps.ghApi` seam is injectable (never real `gh` in tests):
// `ghApi(args)` is invoked as if `gh api ${args.join(' ')}` and returns a
// non-throwing `{stdout, failure, status}` — the same object shape
// release-merged.js's own (pre-extraction) ghApi already used, extended
// with `status` so a 404 can be told apart from a genuine failure. A failed
// call may also carry `error`, the thrown error's text (optional; `defaultGhApi`
// sets it, #4495): a bootstrap refusal is surfaced to the user verbatim.
// Every call also passes a second argument, `ghApi(args, call)`: the name of the call
// ('read the claim', 'write the claim', 'read the claims branch', 'read the repository',
// 'read a branch head', 'create a branch'). The engine's runner needs it to name the call
// to GitHub; every other caller's runner ignores it (`defaultGhApi` reads its second argument as
// options, and a name string holds no `cwd`).
// `defaultGhApi` below is the real implementation; release-merged.js keeps
// supplying its own ghApi (which never sets `status`) and no `gitRunner`,
// so `readClaimBlob`'s `absent` branch simply never fires there and it stays
// on the contents-API-only path deliberately — see release-merged.js's
// delegation comments for why that is exactly the pre-extraction behavior,
// unchanged. `deps.gitRunner` is optional — omitted, both functions skip
// straight to the contents-API path (the gh-absent/MCP fallback seam).
//
// `writeClaimBlob` also guards content shape (#821): a batch/multi-record
// caller whose payload computation goes wrong (e.g. an array index or lookup
// that silently evaluates to `undefined` for one record while the loop keeps
// going for the others) can otherwise write the literal string "undefined" —
// `JSON.stringify(undefined)` returns the JS value `undefined`, not a string,
// and coerces to that literal the moment it's concatenated or templated —
// into `claims/issue-{n}.json` instead of throwing. Being the one write path
// every caller shares (tests/claims-single-write-path.test.js) is what makes
// a single guard here effective against every caller, present and future,
// rather than chasing the defect at each call site individually.
'use strict';

const { execFileSync } = require('child_process');
const { CLAIMS_BRANCH } = require('./claims');
const {
  readClaimBlobGit, writeClaimBlobGit, bootstrapClaimsBranchGit, defaultRunner,
} = require('./claims-git-cas');
const { GH_TIMEOUT_MS, escapeRegExp } = require('../shared-primitives');
const { normalizePrListing } = require('./mcp-pr-shape');
const { ghOptions, repoSlug, normalizeHost } = require('../repo-resolve');
const { readRepoIdentity } = require('../gh-cache/repo-identity');

// How many times `writeClaimBlob` re-leases and re-pushes a git-CAS write
// whose rejection a fresh read proves spurious (#787 final-review finding I1 —
// see that function). Bounded: an unbounded retry against a busy
// `claims-registry` branch would spin, and a rejection that stays spurious
// across every attempt is itself a transient condition, not a contest.
const MAX_CAS_ATTEMPTS = 3;
// Randomized, increasing backoff between git-CAS retry attempts — same
// rationale as health-core/durable-state.js's casBackoffMs (a proven-spurious
// rejection is exactly as likely to collide again on an immediate retry with
// no de-synchronization from other writers on the same busy branch tip).
const CAS_BACKOFF_BASE_MS = 100;
const CAS_BACKOFF_JITTER_MS = 100;

function casBackoffMs(attempt) {
  return attempt * CAS_BACKOFF_BASE_MS + Math.random() * CAS_BACKOFF_JITTER_MS;
}

// Synchronous sleep (matches this module's execFileSync-based style).
// Injectable via deps.sleep so tests substitute a fake instead of blocking.
function defaultSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function claimPath(issueNumber) {
  return `claims/issue-${issueNumber}.json`;
}

// (#821) Guards every write against the exact defect class a batch/multi-record
// claim-acquisition path can produce: a value that evaluates to `undefined`
// before `JSON.stringify` — which itself returns the actual JS `undefined`,
// not a string, for an `undefined` argument — and is then coerced to the
// literal 9-character string "undefined" the instant it's concatenated or
// templated (`` `${undefined}` `` === `'undefined'`) rather than throwing.
// Fails closed: content that is not a non-empty string, or does not parse as
// a plain JSON object (not an array, not `null`), is never well-formed claim
// content — `writeClaimBlob` below refuses it before either transport is ever
// attempted, so the malformed value never reaches `claims-registry` as a
// commit or a contents-API PUT.
function isWellFormedClaimContent(content) {
  if (typeof content !== 'string' || content === '') return false;
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return false;
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
}

// The text of a caught execFileSync error: message, stderr and stdout joined.
// `classifyGhApiError` matches on it; `defaultGhApi` returns it as `error`.
function ghErrorText(e) {
  return [e && e.message, e && e.stderr, e && e.stdout].filter(Boolean).map(String).join(' ');
}

// (#4899) The text of a refused claim read or write, for `permissionStop`. The
// store's `error` is the failed command's message plus its stderr, so a real
// refusal opens with a `Command failed: gh api ... -f content=<base64 claim>`
// line (the command line and the claim payload, which do not belong in the
// reason) and then repeats gh's own stderr. Drop that line and any exact
// duplicate line, leaving GitHub's text; nothing left is the empty string.
function refusalText(error) {
  const seen = new Set();
  const kept = [];
  for (const line of String(error || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('Command failed:') || seen.has(trimmed)) continue;
    seen.add(trimmed);
    kept.push(trimmed);
  }
  return kept.join('\n');
}

// Pure: classify a caught execFileSync error into {failure, status} — split
// out from defaultGhApi's catch block so the text-matching regexes below are
// unit-testable without touching the real `gh` binary. Direct callers:
// `defaultGhApi`, `release-claim/release.js`, `reconcile/preflight.js`,
// `reconcile/pr-state.js`, `reconcile/release-merged.js`.
//
// `_shared/issue-claims.md`'s "The lock" step 1 documents a 404 as a normal
// outcome ("file does not exist"), not an error — gh reports it as
// `gh: Not Found (HTTP 404)` on stderr, so a thrown error whose text
// contains "HTTP 404" or "Not Found" is reported as `{status: 404,
// failure: null}` rather than folded into `network-failure`.
//
// A 422 is the other non-error rejection a claim write can hit: a lost race
// on a create-only write (someone else's landed first) or a sha-mismatch on
// a conditional write. Live-confirmed GitHub wording for the create-race
// case (gh-api-module-pattern skill): `Validation failed: Target issue has
// already been taken`. Accept the HTTP status text ("HTTP 422"), the reason
// phrase ("Unprocessable"), and the observed body text ("Validation
// failed") — any one of the three still classifies as a write-conflict
// (`status: 422`) rather than falling through to a generic
// `network-failure`, which is what `writeClaimBlob` uses to tell a lost
// race apart from a real transient failure (see that function).
//
// A 409 is the Contents API's own rejection for a conditional-write sha
// mismatch — the RECLAIM-path equivalent of the 422 create-race above (a
// stale/tombstone target someone else re-claimed between this read and this
// write). Symmetric with the 422 block: accept the HTTP status text ("HTTP
// 409"), the reason phrase ("Conflict"), or the sha-mismatch body wording
// ("does not match") — any one classifies as `status: 409`, the same
// write-conflict signal `writeClaimBlob` folds into `conflict: true`.
// Without this branch a lost reclaim race fell through to
// `network-failure`, routing `bin/claim-targets.js` to transient (exit 4)
// instead of contested (exit 3) — #723.
//
// ENOENT (no `gh` binary) is reported separately as `gh-absent` so a
// preflight CLI can name the real fallback instead of a generic failure.
//
// A secondary/abuse rate limit (403 + "secondary rate limit" text, an abuse
// detection mechanism message, or a `Retry-After` header) is checked first,
// before every other branch — it must never be misread as a contest or a
// generic network failure (record-697's incident read exactly that way
// before diagnosis; #787's amendment requires this to classify as its own
// distinct, transient outcome).
//
// An HTTP 401 or 403 that is not a rate limit is `permission-denied` (with
// `status` the number 401 or 403): the token reached GitHub and was refused,
// which is a refusal, not transport — folding it into `network-failure` made
// a permissions problem read as a retryable network one (#4756). A primary
// rate limit is excluded: "API rate limit exceeded" or `X-RateLimit-Remaining:
// 0` (a 403 or 429) stays `network-failure`, since waiting clears it and a
// permission verdict there would be wrong (`_shared/github-rate-limit.md`).
//
// Outcomes by retry class (#4756 — the one rule the claims-branch bootstrap
// applies, via `TRANSIENT_BOOTSTRAP_FAILURES` below): `network-failure` (also
// the catch-all for any text no pattern here matches, an unrecognised 4xx
// included) and `secondary-rate-limit` are transient — a later run may
// succeed. `permission-denied`, `gh-absent` and every `failure: null` status
// answer (404, 409, 410, 422) are answers a retry will not change.
// A 410 is an answer (classifyGhApiError), but where a success is read as "no failure" it must not read as one: these sites keep
// what a 410 meant before it was classified, a failure a later run may not repeat.
const isGone = (r) => r.failure === null && r.status === 410;

function classifyGhApiError(e) {
  if (e && e.code === 'ENOENT') return { failure: 'gh-absent', status: null };
  const text = ghErrorText(e);
  if (/secondary rate limit|abuse detection mechanism|Retry-After/i.test(text)) return { failure: 'secondary-rate-limit', status: 403 };
  if (/HTTP 404|Not Found/.test(text)) return { failure: null, status: 404 };
  if (/HTTP 410\b/.test(text)) return { failure: null, status: 410 };
  if (/HTTP 422|Unprocessable|Validation failed/.test(text)) return { failure: null, status: 422 };
  if (/HTTP 409|Conflict|does not match/i.test(text)) return { failure: null, status: 409 };
  if (/API rate limit exceeded|X-RateLimit-Remaining:\s*0\b/i.test(text)) return { failure: 'network-failure', status: null };
  const denied = /HTTP (401|403)\b/.exec(text);
  if (denied) return { failure: 'permission-denied', status: Number(denied[1]) };
  return { failure: 'network-failure', status: null };
}

// The real ghApi. A failed call also carries `error`, the thrown error's text
// (#4495): a bootstrap refusal is surfaced to the user verbatim, and the
// classified `{failure, status}` alone drops the reason (a 4xx is data, not
// a throw, on this seam). `opts.cwd` (#4794) is the repo the call is about, so
// the seam reads its origin rather than process.cwd()'s; with none, unchanged.
function defaultGhApi(args, opts = {}) {
  const ghArgs = ['api', ...args];
  try {
    const stdout = execFileSync('gh', ghArgs, ghOptions(ghArgs, {
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GH_TIMEOUT_MS,
      windowsHide: true,
    }));
    return { stdout, failure: null, status: null };
  } catch (e) {
    const { failure, status } = classifyGhApiError(e);
    return { stdout: null, failure, status, error: ghErrorText(e) };
  }
}

// (ghApi, repoSlug) -> { entries: [{name, sha}], failure: null|'gh-absent'|'network-failure'|'secondary-rate-limit'|'permission-denied'|'truncated' }
// #3098: the Contents-API directory listing this used to make caps at 1000
// entries (GitHub's own documented limit for that endpoint) — silently, with
// no truncation signal at all. `claims-registry` long since passed that
// count, so every claim filed after the 1000th-sorted entry (roughly #2983
// and up, measured 2026-10-10) was invisible to every caller of this
// function. The Git Trees API has no such cap and reports `truncated: true`
// on the rare response that still can't fit (GitHub's own ceiling there is
// much higher — tree-wide byte/entry limits, not a flat 1000), so a listing
// this function can't prove complete is surfaced as its own failure value
// rather than returned as a silently partial list. `recursive=1` walks the
// whole tree in one call; `claims/` is flat and single-level, so the
// `startswith("claims/")` filter below is just excluding any OTHER top-level
// blob the branch happens to carry (there are none today, but nothing
// guarantees that stays true), not flattening real subdirectories.
// `recursive=1` is a literal query-string segment on the path, never a
// `-f`/`-F` field — `gh api` switches its default method to POST the
// instant any `-f`/`-F` is present (`gh help api`), and this endpoint has no
// POST route, so that shape 404s silently on every real call (confirmed
// live against this repo's own claims-registry tree: `-f recursive=1` with
// no explicit method 404s; the identical request with `recursive=1` folded
// into the path succeeds). `defaultGhApi`'s 404 branch maps to `{failure:
// null, status: 404}` (a legitimate "not found" elsewhere in this module —
// see `classifyGhApiError`'s header comment), so a POST-switched call here
// would come back as `{entries: [], failure: null}`: a silent, complete-
// looking empty list — a worse failure mode than the 1000-entry cap this
// function exists to remove.
function listClaimEntries(ghApi, repoSlug) {
  const r = ghApi([
    `repos/${repoSlug}/git/trees/${CLAIMS_BRANCH}?recursive=1`,
    '-q', '{truncated: .truncated, entries: [.tree[] | select(.type == "blob" and (.path | startswith("claims/"))) | {name: (.path | split("/") | last), sha: .sha}]}',
  ], 'read the claims branch');
  if (r.failure) return { entries: [], failure: r.failure };
  if (isGone(r)) return { entries: [], failure: 'network-failure' };
  let parsed;
  try {
    parsed = JSON.parse(r.stdout || '{}');
  } catch {
    return { entries: [], failure: 'network-failure' };
  }
  if (parsed.truncated) return { entries: [], failure: 'truncated' };
  return { entries: Array.isArray(parsed.entries) ? parsed.entries : [], failure: null };
}

// (deps: {ghApi, gitRunner?}, repoSlug, issueNumber, knownTip?) -> { content, sha, failure, absent, via?, error? }
// (`error?` is present on a `permission-denied` failure only, see `permissionErrorField`.)
// Tries git-CAS first (no `gitRunner` dep = skip straight to contents-API,
// the gh-absent/MCP-only-sandbox seam #787's amendment requires — see
// `_shared/issue-claims.md`). A git-CAS transport failure (auth, no remote
// access) falls back to contents-API silently — the documented degrade, not
// an error. `sha` doubles as the git-CAS tip sha (a **commit** sha) when this
// read came from git, and is the blob sha when it came from the contents API —
// two different shapes, only distinguishable by which transport produced them.
// `writeClaimBlob` takes it as a compare-and-swap lease for whichever
// transport it tries FIRST, and never carries it across a transport fallback
// (see that function — a git-tip sha is not a valid contents-API `sha`).
// `absent: true` (with `failure: null`) also fires on the contents-API path
// only when the ghApi dep sets `status: 404` — a caller whose ghApi never
// sets `status` (release-merged's own, pre-extraction) simply never sees
// `absent: true` there; every failure still lands as
// `gh-absent`/`network-failure`, exactly as before this extraction.
//
// `knownTip` (#1467) is an optional pre-known git-CAS branch tip, forwarded
// verbatim to `readClaimBlobGit` — see that function's own doc comment for
// why trusting a caller-supplied tip here is safe. Every existing caller
// omits it (defaults to `null`, i.e. "fetch fresh") and is unaffected.
// `via: 'git'` is set ONLY on a genuine git-CAS success, so a batch caller
// (`bin/lib/claim-targets/claim-targets.js`) can tell a chainable git tip
// (`sha` is a commit sha) apart from a contents-API blob sha — which is
// never chainable and must never carry a `via` key, to avoid changing the
// shape of the plain contents-API-only path any existing caller already
// depends on.
function readClaimBlob(deps, repoSlug, issueNumber, knownTip = null) {
  if (deps.gitRunner) {
    const gitResult = readClaimBlobGit({ issueNumber, runner: deps.gitRunner, knownTip });
    if (gitResult.failure === null) {
      return {
        content: gitResult.content, sha: gitResult.tipSha, failure: null, absent: gitResult.absent, via: 'git',
        // (#4495) only when the remote has no claims-registry branch at all
        ...(gitResult.branchMissing ? { branchMissing: true } : {}),
      };
    }
    // fall through to contents-API on a git-side transport failure
  }
  return readClaimBlobContentsApi(deps.ghApi, repoSlug, issueNumber);
}

// (#4899) The forge's own refusal text rides on a `permission-denied` result
// only, so a caller can name why the claim registry refused it. Every other
// failure keeps its exact shape (no `error` key).
function permissionErrorField(r) {
  return r.failure === 'permission-denied' && r.error ? { error: r.error } : {};
}

// (ghApi, repoSlug, issueNumber) -> { content, sha, failure, absent, error? }
// (`error?` is present on a `permission-denied` failure only, see `permissionErrorField`.)
// The contents-API half of `readClaimBlob`, split out so `writeClaimBlob`'s
// transport-fallback path can re-derive a contents-API-shaped blob sha
// without re-entering the git-CAS branch. Same return shape (and same single
// `gh api` call) `readClaimBlob` has always produced on this path — a pure
// extraction, no behavior change.
function readClaimBlobContentsApi(ghApi, repoSlug, issueNumber) {
  const r = ghApi([`repos/${repoSlug}/contents/${claimPath(issueNumber)}?ref=${CLAIMS_BRANCH}`, '-q', '{content: (.content | @base64d), sha: .sha}'], 'read the claim');
  if (r.status === 404) return { content: null, sha: null, failure: null, absent: true };
  if (r.failure) return { content: null, sha: null, failure: r.failure, absent: false, ...permissionErrorField(r) };
  try {
    const parsed = JSON.parse(r.stdout);
    return { content: parsed.content, sha: parsed.sha, failure: null, absent: false };
  } catch {
    return { content: null, sha: null, failure: 'network-failure', absent: false };
  }
}

function defaultRunGh(args) {
  return execFileSync('gh', args, ghOptions(args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GH_TIMEOUT_MS,
    windowsHide: true,
  }));
}

// (runGh?) -> string|null. `runGh(args)` returns stdout; a thrown error
// propagates unchanged. An empty or absent answer resolves to null. Callers
// that classify the failure (claim-targets' retry-on-timeout) use this one.
function resolveRepoSlugOrThrow(runGh = defaultRunGh) {
  // An empty answer is the unresolved slug, as before: '{}' reads as a partial identity (not stored).
  const run = (args) => String(runGh(args) || '').trim() || '{}';
  return readRepoIdentity({ run, cwd: process.cwd() }).nameWithOwner;
}

// (runGh?) -> string|null. The non-throwing form of `resolveRepoSlugOrThrow`:
// any failure resolves to null (the unresolved-slug case).
function resolveRepoSlug(runGh = defaultRunGh) {
  try {
    return resolveRepoSlugOrThrow(runGh);
  } catch {
    return null;
  }
}

function unresolvedSlugGhApi() {
  return { stdout: null, failure: 'repo-slug-unresolved', status: null };
}

// (#4794) The contents-API leg for an origin the #4933 gate refused: no request, and the
// `unknown-host` failure `createClaimReader` pairs with the refusal text.
function refusedOriginGhApi() {
  return { stdout: null, failure: 'unknown-host', status: null };
}

// (#3393) `repos/null/contents/...` is never a valid request: an unresolved
// repo slug used to reach the contents API as the literal `null` and 404,
// which read as "claim absent" — a false "no claim" for a claim that may
// exist. `createClaimReader` is the one chained claim reader the skills
// build on: an unresolved slug makes the contents-API leg a `repo-slug-
// unresolved` failure instead of a request, so the git leg's answer stands
// and a git failure stays a failure, never absent.
// ({gitRunner?, ghApi?, repoSlug?, repoRefusal?, runGh?}) -> {repoSlug, read(issueNumber)}
// `repoSlug` is used as given when the key is present (including `null`);
// otherwise it is resolved through `runGh`. `repoRefusal` (#4794) is the #4933
// gate's refusal text for a refused origin: the contents-API leg then makes no
// request and `read` returns `{failure: 'unknown-host', detail: repoRefusal}`
// where it would return `repo-slug-unresolved`. `read` returns `{content}` (null
// content = absent) or `{failure}`, and chains the git tip across calls so a
// batch of reads costs one fetch.
function createClaimReader(opts = {}) {
  const { gitRunner = defaultRunner, ghApi = defaultGhApi, runGh, repoRefusal } = opts;
  const slug = Object.prototype.hasOwnProperty.call(opts, 'repoSlug') ? opts.repoSlug : resolveRepoSlug(runGh);
  const noSlugGhApi = repoRefusal ? refusedOriginGhApi : unresolvedSlugGhApi;
  const deps = { gitRunner, ghApi: slug ? ghApi : noSlugGhApi };
  let tip = null;
  function read(issueNumber) {
    const r = readClaimBlob(deps, slug, issueNumber, tip);
    if (r.failure === 'unknown-host' && repoRefusal) return { failure: r.failure, detail: repoRefusal };
    if (r.failure) return { failure: r.failure };
    if (r.via === 'git') tip = r.sha;
    return { content: r.absent ? null : r.content };
  }
  return { repoSlug: slug, read };
}

// (deps: {ghApi, gitRunner?}, repoSlug, issueNumber,
//  {content, sha, createOnly, expectedContent, message})
// -> { ok, conflict?, secondaryRateLimit?, failure }
//
// `expectedContent` is the blob content the decision to make THIS write was
// based on — the `content` the caller's own preceding read returned (`null`/
// omitted for a `createOnly` write, which has no prior content to compare
// against). It is the fix for the two final-review findings on #787, which
// share one root cause — trusting a lease that was re-derived AFTER the write
// decision was made:
//
//   * **C1 (lost update).** The contents-API fallback below used to re-derive
//     a fresh blob sha and write with it unconditionally. If another agent's
//     claim landed while the git-CAS attempt was failing, that write silently
//     clobbered it — a double-claim. The fallback now compares the fresh read
//     against `expectedContent` and reports a genuine contest instead.
//   * **I1 (spurious contest).** `writeClaimBlobGit`'s `--force-with-lease` is
//     leased on the whole `claims-registry` branch tip, not on this claim's
//     file, so ANY concurrent commit to the registry — including one claiming
//     an unrelated issue — rejects the push. Every caller treats a rejection
//     as a per-file contest (aborting a whole group claim, or stranding a live
//     claim whose label the rollback already stripped). A rejection now
//     triggers a fresh git read: content actually changed = a genuine contest,
//     reported as before; content unchanged = unrelated branch activity, so
//     the write retries on the fresh tip, up to `MAX_CAS_ATTEMPTS`. Still
//     spurious on the last attempt = `transport-failure` (transient — the
//     branch is too busy to land on), never a manufactured contest.
//
// Both verifications live strictly inside the `deps.gitRunner && sha` block.
// A caller with no `gitRunner` (or no `sha` lease) — `release-merged.js`'s
// contents-API-only path — reaches the PUT below exactly as it always did:
// no fresh read, and `expectedContent` neither needed nor consulted.
//
// `sha` here is the compare-and-swap lease for the transport tried FIRST —
// the git-CAS branch tip (a **commit** sha) when the preceding read went
// through git, the contents-API blob sha otherwise. The two shapes are never
// interchangeable, so a lease is NEVER carried across a transport fallback:
// handing a git tip sha to the contents API's `-f sha=` would be rejected as
// a 409/422 and misreport a transient git-side failure as a contest — the
// exact secondary-rate-limit-read-as-contested regression #787's amendment
// exists to prevent (record-697). On fallback this re-reads the blob through
// the contents API (`readClaimBlobContentsApi`) to derive a correctly-shaped
// lease AND to verify the content is still what this write's decision was
// based on (C1 above); a failure there returns that failure (never a spurious
// contest), and a now-absent or now-different target IS a genuine contest (the
// claim was released, broken, or re-taken since the git read).
//
// git-CAS is attempted whenever both a `gitRunner` dep AND a `sha` lease are
// present — including a create-only write (`createOnly: true`), which is the
// fleet's most-contended write and the whole reason for moving off the
// contents API: adding a new `claims/issue-{n}.json` is still a commit built
// on the current tip and protected by the same `--force-with-lease`, so the
// tip sha is a valid lease for it. `createOnly` only changes the fallback
// behavior: no fresh read (there is no existing blob to re-derive a sha
// from) and never a `-f sha=` argument on the PUT, so a create-only write
// keeps its create-vs-clobber semantics on either transport; its own
// post-rejection verification is `absent` vs not-absent rather than a content
// comparison, since a create-only write's premise is exactly "nothing is
// there". A git-CAS contest, once a fresh read confirms it is genuine, is
// reported as-is (never silently retried against contents-API — that would
// race the same write twice under two different concurrency mechanisms). A
// git-CAS secondary-rate-limit or transport-failure falls back to
// contents-API once.
//
// `sha` included in the contents-API fallback only when provided and this is
// not a create-only write: omitted = create-only (PUT rejects if the path
// already exists), present = conditional-update (must match the blob's
// current sha) — the create-vs-reclaim split `_shared/issue-claims.md`'s
// "The lock" steps 3-4 document. A `status: 422` or `status: 409` response (see
// `classifyGhApiError`) is a genuine write-conflict — someone else's
// create-only write landed first (422), or a conditional write's sha no
// longer matches because someone else's reclaim landed first (409) — and
// must resolve `ok: false` on its own, not fall through to the generic
// `status !== 404` formula below (422 / 409 !== 404 would otherwise read as
// success). Callers distinguish this from a transient `ghApi` failure via
// `conflict: true` vs a non-null `failure` — `_shared/issue-claims.md`'s
// "the lock" step 3: "a rejection on either transport is contested — same
// handling as `'live'`, not a retry." A consumer supplying its own `ghApi`
// that never sets `status` (e.g. `release-merged.js`) never sees
// `status === 422` or `status === 409` here, so its `ok` computation is
// unchanged by this branch — see that module's delegation comments.
function writeClaimBlob(deps, repoSlug, issueNumber, {
  content, sha, createOnly = false, expectedContent, message,
}) {
  // #821: reject a malformed `content` before either transport is ever
  // attempted — this is the one code path every claim/release writer shares
  // (tests/claims-single-write-path.test.js), so a guard here covers every
  // caller, present and future, regardless of which one computed the bad
  // value. Never classified as `conflict`/`secondaryRateLimit` — a caller bug
  // must surface distinctly, not be retried as if it were contention.
  if (!isWellFormedClaimContent(content)) {
    return { ok: false, failure: 'invalid-content' };
  }
  if (deps.gitRunner && sha) {
    let leaseSha = sha;
    for (let attempt = 1; attempt <= MAX_CAS_ATTEMPTS; attempt += 1) {
      const gitResult = writeClaimBlobGit({
        issueNumber, content, message, expectedTipSha: leaseSha, runner: deps.gitRunner,
      });
      if (gitResult.ok) return gitResult;
      if (!gitResult.conflict) break; // transport-failure or secondaryRateLimit -> contents-API fallback below
      // A rejected push could mean THIS claim genuinely changed, or that an
      // unrelated commit moved the branch tip (#787 final-review finding I1
      // — the lease is branch-wide, not per-file). Disambiguate with a
      // fresh git read before deciding.
      const freshGit = readClaimBlobGit({ issueNumber, runner: deps.gitRunner });
      if (freshGit.failure) return { ok: false, failure: 'transport-failure' };
      // (#4495) the branch vanished between the rejected push and this re-read:
      // a missing branch, not a claim someone else took.
      if (freshGit.branchMissing) return { ok: false, branchMissing: true, failure: null };
      const unchanged = createOnly
        ? freshGit.absent
        : (!freshGit.absent && freshGit.content === expectedContent);
      if (!unchanged) return { ok: false, conflict: true, failure: null }; // genuine contest
      if (attempt === MAX_CAS_ATTEMPTS) break; // proven spurious every time, but couldn't land the CAS on git — fall through to the contents-API fallback below instead of reporting a bare transient failure
      leaseSha = freshGit.tipSha; // unrelated activity — retry with the fresh lease
      (deps.sleep || defaultSleep)(casBackoffMs(attempt));
    }
    // Fell through from a non-conflict git failure (transport-failure or
    // secondaryRateLimit). NEVER reuse the git tip sha as a contents-API
    // lease (wrong shape). NEVER write blind with a freshly re-derived lease
    // either (#787 final-review finding C1 — that was a lost-update: the
    // fresh lease is valid for SOME write, but not necessarily the one this
    // caller decided to make). Verify content before proceeding. A create-only
    // write skips this — it sends no sha at all, so there is nothing to
    // re-derive.
    if (!createOnly) {
      const fresh = readClaimBlobContentsApi(deps.ghApi, repoSlug, issueNumber);
      if (fresh.failure) return { ok: false, failure: fresh.failure, ...permissionErrorField(fresh) };
      // This write's own target content is already the live blob — an
      // earlier git-CAS push landed server-side but its local ack was lost
      // to the transport failure that brought us here. Report the success
      // that already happened instead of a contest against ourselves.
      if (!fresh.absent && fresh.content === content) return { ok: true, failure: null };
      if (fresh.absent || fresh.content !== expectedContent) return { ok: false, conflict: true, failure: null };
      sha = fresh.sha;
    }
  }
  const encoded = Buffer.from(content, 'utf8').toString('base64');
  const args = [
    '--method', 'PUT', `repos/${repoSlug}/contents/${claimPath(issueNumber)}`,
    '-f', `message=${message}`,
    '-f', `content=${encoded}`,
    '-f', `branch=${CLAIMS_BRANCH}`,
  ];
  if (!createOnly && sha) args.push('-f', `sha=${sha}`);
  const r = deps.ghApi(args, 'write the claim');
  if (r.failure === 'secondary-rate-limit') return { ok: false, secondaryRateLimit: true, failure: null };
  // A 404 on the PUT joins 422/409 here — release.js's own header comment
  // has always documented all three as "not by itself evidence of
  // already-released" (a 404 there reads as "already swept", but per that
  // same comment still needs the caller's re-verification before believing
  // it) — this is what makes that documented contract actually hold: without
  // it, a caller whose ghApi never sets `status` (release-merged.js) is
  // unaffected (this branch can't fire for it), but one that does — a PUT
  // rejected 404 — used to fall to the generic `{ok:false, failure:null}`
  // below with no `conflict` flag, silently skipping the exact
  // re-verification the header comment already promises.
  if (r.status === 422 || r.status === 409 || r.status === 404) {
    // Same self-write check as the pre-PUT fallback above, for the paths
    // that reach the PUT directly (createOnly skips that block entirely,
    // and a plain contents-API-only caller with no gitRunner either) — a
    // rejection here can mean this exact write already landed via an
    // earlier attempt whose local ack was lost, not a real contest.
    const fresh = readClaimBlobContentsApi(deps.ghApi, repoSlug, issueNumber);
    if (!fresh.failure && !fresh.absent && fresh.content === content) return { ok: true, failure: null };
    // (#4899) A refused re-read cannot tell a contest from a refusal, and a
    // refusal is what it most likely is: report it instead of a manufactured
    // contest. Any other re-read failure keeps today's `conflict: true`.
    if (fresh.failure === 'permission-denied') return { ok: false, failure: fresh.failure, ...permissionErrorField(fresh) };
    // (#4495) Nothing there: either a real contest (the claim was released or
    // swept since) or the claims-registry branch itself does not exist, which
    // makes the PUT fail the same way. Only the branch lookup tells them
    // apart; an unanswerable one is never a manufactured contest — it reports
    // the lookup's own failure kind as-is (a network failure, a rate limit, or
    // `permission-denied`), and the caller decides what that kind means.
    if (!fresh.failure && fresh.absent) {
      const lookup = readClaimsBranch(deps.ghApi, repoSlug);
      if (lookup.exists === false) return { ok: false, branchMissing: true, failure: null };
      if (lookup.exists === null) return { ok: false, failure: lookup.result.failure, ...permissionErrorField(lookup.result) };
    }
    return { ok: false, conflict: true, failure: null };
  }
  if (isGone(r)) return { ok: false, failure: 'network-failure' };
  return { ok: r.failure === null, failure: r.failure, ...permissionErrorField(r) };
}

// (ghApi, repoSlug) -> { exists: true | false | null, result }
// The branch lookup behind `claimsBranchExists`, keeping the raw ghApi answer
// so a caller that must tell WHY the lookup could not answer (the bootstrap's
// 422 re-read) can read the failure kind. `exists` is null = could not tell.
function readClaimsBranch(ghApi, repoSlug) {
  return readBranchRaw(ghApi, repoSlug, CLAIMS_BRANCH);
}

// The branch-parameterized read behind `readClaimsBranch` and `createBranchContentsApi`'s
// 422 re-read (the release-state store creates its own branch through the latter).
function readBranchRaw(ghApi, repoSlug, branch) {
  const result = ghApi([`repos/${repoSlug}/branches/${branch}`, '-q', '.name'], 'read the claims branch');
  if (result.status === 404) return { exists: false, result };
  if (result.failure || isGone(result)) return { exists: null, result };
  return { exists: true, result };
}

// (ghApi, repoSlug) -> true | false | null   (null = could not tell)
// Whether the remote has the `CLAIMS_BRANCH` branch, over the same
// never-throwing seam as every contents-API call here (#4495).
function claimsBranchExists(ghApi, repoSlug) {
  return readClaimsBranch(ghApi, repoSlug).exists;
}

// The one transient-vs-refusal rule for the bootstrap's contents-API leg
// (#4756): a failure is transient exactly when the classifier called it
// `network-failure` (no answer worth acting on: a timeout, a 5xx, a primary
// rate limit) or `secondary-rate-limit` — a later run may succeed. Anything
// else (permission-denied, gh-absent, a status answer with `failure: null`)
// is an answer from the remote or the environment that a retry will not change.
const TRANSIENT_BOOTSTRAP_FAILURES = new Set(['network-failure', 'secondary-rate-limit']);

// A contents-API refusal as a result. The reason is the response text when
// `defaultGhApi` kept it, cleaned by `refusalText` (the `Command failed:` line
// and repeated stderr lines dropped), else the classified failure, else the bare
// status. A transient failure also carries its kind, so the caller can tell a
// network failure from a rate limit; a refusal carries neither key.
function apiRefusal(r) {
  return {
    ok: false,
    reason: refusalText(r.error) || r.failure || `HTTP ${r.status}`,
    ...(TRANSIENT_BOOTSTRAP_FAILURES.has(r.failure) ? { transient: true, failure: r.failure } : {}),
  };
}

// The contents-API leg of `ensureClaimsBranch`: create `branch` (`CLAIMS_BRANCH`
// here; the release-state store passes its own) at the default branch's tip via
// `POST git/refs`. A ref-creation 422 is ambiguous (the branch already exists,
// or a ruleset forbids creating it), so only a re-read of the branch settles it.
function createBranchContentsApi(ghApi, repoSlug, branch) {
  const branchRead = ghApi([`repos/${repoSlug}`, '-q', '.default_branch'], 'read the repository');
  if (branchRead.failure || branchRead.status) return apiRefusal(branchRead);
  const defaultBranch = String(branchRead.stdout || '').trim();
  if (!defaultBranch) return { ok: false, reason: 'the repository reported no default branch' };
  const encoded = defaultBranch.split('/').map(encodeURIComponent).join('/');
  const tipRead = ghApi([`repos/${repoSlug}/git/ref/heads/${encoded}`, '-q', '.object.sha'], 'read a branch head');
  if (tipRead.failure || tipRead.status) return apiRefusal(tipRead);
  const tipSha = String(tipRead.stdout || '').trim();
  if (!tipSha) return { ok: false, reason: `the default branch ${defaultBranch} reported no tip sha` };
  const r = ghApi([
    '--method', 'POST', `repos/${repoSlug}/git/refs`,
    '-f', `ref=refs/heads/${branch}`,
    '-f', `sha=${tipSha}`,
  ], 'create a branch');
  if (r.failure === null && r.status === null) return { ok: true, created: true };
  if (r.status === 422) {
    // Branch on the raw re-read, not on `exists` (which counts any failure-free,
    // non-404 answer as "there"): only a clean answer proves the lost race.
    const { result } = readBranchRaw(ghApi, repoSlug, branch);
    if (result.failure === null && result.status === null) return { ok: true, created: false };
    const postRefusal = apiRefusal(r);
    if (result.status === 404) return postRefusal;
    // The re-read could not settle it: its own failure kind decides transient
    // vs refusal, and the POST's reason stays in front. A status answer with
    // `failure: null` (a 409, a 422) is a refusal, never a guessed lost race.
    const reread = apiRefusal(result);
    return { ...reread, reason: `${postRefusal.reason}; branch re-read: ${reread.reason}` };
  }
  return apiRefusal(r);
}

// (deps: {ghApi, gitRunner?}, repoSlug)
// -> { ok: true, created, via: 'git' | 'contents-api' }
//  | { ok: false, reason }
//  | { ok: false, reason, transient: true, failure: 'network-failure' | 'secondary-rate-limit' }
// Creates the missing `CLAIMS_BRANCH` (#4495) — the one bootstrap every
// caller shares: a git push first (when a `gitRunner` is supplied), the
// contents API when git cannot. A refusal is never retried; `reason` carries
// each leg's own text verbatim. `transient: true` marks a contents-API leg
// whose failure was a network failure or a secondary rate limit (see
// TRANSIENT_BOOTSTRAP_FAILURES) — a later run may succeed, so it is no refusal
// to act on; `failure` names which of the two it was.
function ensureClaimsBranch(deps, repoSlug) {
  const reasons = [];
  if (deps.gitRunner) {
    const g = bootstrapClaimsBranchGit({ runner: deps.gitRunner });
    if (g.ok) return { ok: true, created: g.created, via: 'git' };
    reasons.push(`git: ${g.reason}`);
  }
  const a = createBranchContentsApi(deps.ghApi, repoSlug, CLAIMS_BRANCH);
  if (a.ok) return { ok: true, created: a.created, via: 'contents-api' };
  reasons.push(`contents-api: ${a.reason}`);
  return { ok: false, reason: reasons.join('; '), ...(a.transient ? { transient: true, failure: a.failure } : {}) };
}

// host: the run's one resolved host (a `resolveRepoTarget` result's `host`),
// compared normalized (case-insensitive, trailing dots ignored); null/absent
// reads as github.com.
function isSameRepoPrUrl(link, owner, repo, host = null) {
  if (typeof link !== 'string') return false;
  if (typeof owner !== 'string' || !owner || typeof repo !== 'string' || !repo) return false;
  const re = new RegExp(`^https://([^/]+)/${escapeRegExp(owner)}/${escapeRegExp(repo)}/pull/\\d+$`);
  const m = re.exec(link);
  return m !== null && normalizeHost(m[1]) === normalizeHost(host || 'github.com');
}

// content: the raw tombstone blob text just read. gh: the generic throwing
// gh runner (NOT ghApi — this needs `gh pr view`, not a contents-API call).
// owner/repo: the SAME owner/repo as the issue being claimed. Moved here
// verbatim from the now-retired claim-engine.js (#787 consolidation) — see
// `_shared/issue-claims.md`'s "in-flight detection" section for the full
// #315 rationale: a `pr-opened:` tombstone whose linked PR is still open
// means a build already completed and is awaiting merge, so reclaiming here
// would race that open PR. `link` is untrusted (any session with
// registry-branch write access can set it), so this validates it — a
// well-formed `https://{host}/{owner}/{repo}/pull/{number}` URL for the
// SAME owner/repo as the issue being claimed, its host compared normalized
// against the run's one resolved `host` (github.com by default) — before ever
// calling `gh`.
function tombstoneInFlightPr(content, gh, owner, repo, host = null) {
  try {
    const parsed = JSON.parse(content);
    const reason = parsed && parsed.reason;
    const link = parsed && parsed.link;
    if (typeof reason !== 'string' || !reason.startsWith('pr-opened:')) return null;
    if (!isSameRepoPrUrl(link, owner, repo, host)) return null;
    const state = gh(['pr', 'view', link, '--json', 'state', '--jq', '.state']).trim();
    return state === 'OPEN' ? { link } : null;
  } catch {
    return null; // fail open — a broken check must never block a legitimate reclaim
  }
}

// RUN_ID_SHAPE is the canonical run-id shape (`_shared/run-dir-resolution.md`'s
// ISO-timestamp + kebab spec-slug convention). Agents no longer run it from
// prose in `_shared/issue-claims.md` or `tidy/scan-procedures.md` — both call
// `bin/stale-claim-pr.js` (#4596); only `flow/claim-targets.md` still restates
// it, and tests/issue-claims-stale-open-pr-conformance.test.js pins every
// remaining copy to this constant's `.source`.
const RUN_ID_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{6}-[a-z0-9][a-z0-9-]*$/;
const OPEN_PR_LIST_LIMIT = 1000;

// The `gh pr list` argv staleClaimInFlightPr runs — exported so the CLI
// (`bin/stale-claim-pr.js`, #4596) and the agent's MCP fetch name one listing.
// `target` is a `resolveRepoTarget` result ({ host, ghRepo }); null keeps the
// bare `owner/repo`.
function openPrListArgs(owner, repo, target = null) {
  return ['pr', 'list', '--repo', target ? target.ghRepo : repoSlug({ owner, repo }), '--state', 'open',
    '--json', 'url,body,isCrossRepository', '--limit', String(OPEN_PR_LIST_LIMIT)];
}

// The run id a stale claim blob names, or null when it is absent or not
// RUN_ID_SHAPE (untrusted — it must never reach a `gh` call). Throws on
// malformed JSON, like the staleClaimInFlightPr body it was split from.
function staleClaimRunId(content) {
  const parsed = JSON.parse(content);
  const runId = parsed && parsed.runId;
  return typeof runId === 'string' && RUN_ID_SHAPE.test(runId) ? runId : null;
}

// The pure matcher over an already-fetched listing (gh- or MCP-sourced, the
// latter through `normalizePrListing`). Returns `{ url, body }` of the first
// matching entry, or null for a clean no-match; throws when the listing is not
// an array or a no-match listing hit OPEN_PR_LIST_LIMIT (not a clean "no
// marked PR").
function matchStaleClaimPr(runId, prs, owner, repo, host = null) {
  if (!Array.isArray(prs)) throw new Error('open-PR listing is not an array');
  const markers = [`claude-tweaks-run: ${runId}`, `<!-- claude-tweaks-run: ${runId} -->`];
  for (const pr of prs) {
    if (!pr || typeof pr.body !== 'string' || pr.isCrossRepository !== false) continue;
    if (!isSameRepoPrUrl(pr.url, owner, repo, host)) continue;
    if (pr.body.split('\n').some((line) => markers.includes(line.trim()))) return { url: pr.url, body: pr.body };
  }
  if (prs.length >= OPEN_PR_LIST_LIMIT) {
    throw new Error(`open-PR listing hit its ${OPEN_PR_LIST_LIMIT}-entry limit — a marked PR may lie past it`);
  }
  return null;
}

// content: the raw TTL-expired ('stale') claim blob text just read. gh: the
// generic throwing gh runner. owner/repo: the SAME owner/repo as the issue
// being claimed. The 'stale' counterpart of `tombstoneInFlightPr` (#4423): a
// claim that outlived its TTL is not necessarily abandoned — the run may still
// hold an open draft PR (the PR-first integration model makes every worktree
// run born public), and re-claiming would rebuild finished work. The PR's body
// carries the run's `claude-tweaks-run: {runId}` marker, bare or as an HTML
// comment; a match is a trimmed LINE equal to either form, never a substring,
// so a body merely mentioning a run id does not count. `runId` is untrusted
// (any session with registry-branch write access can set it) and is shape-
// checked before it can reach a `gh` call, and the matched PR must be a
// same-repo PR url from a same-repo branch (`isCrossRepository: false`) — a
// fork PR can carry any body, but a run's own draft PR is never cross-repo.
// One `pr list` serves every stale target of a claim run (the caller memoizes
// `gh`). Fails open like its tombstone twin — a broken check must never block
// a legitimate reclaim — but a failed check (a thrown `gh`, an unparseable or
// non-array listing, an entry `normalizePrListing` rejects — the same
// normalizer the `stale-claim-pr.js` CLI runs — or a no-match listing that
// hit OPEN_PR_LIST_LIMIT and so may have cut the marked PR off) is not a
// clean "no marked PR", so the optional trailing `onError(err)` lets the
// caller surface it (#4423). An `onError` that itself throws is swallowed —
// this function always returns null on failure. `target` is the run's one
// `resolveRepoTarget` result ({ host, ghRepo }): the listing's `--repo` and the
// PR-url match both come from it, so they can never name two hosts; null keeps
// today's bare listing and github.com match.
function staleClaimInFlightPr(content, gh, owner, repo, onError, target = null) {
  try {
    const runId = staleClaimRunId(content);
    if (runId === null) return null;
    const prs = normalizePrListing(JSON.parse(gh(openPrListArgs(owner, repo, target))), owner, repo);
    const m = matchStaleClaimPr(runId, prs, owner, repo, target ? target.host : null);
    return m ? { link: m.url } : null;
  } catch (e) {
    if (typeof onError === 'function') {
      try { onError(e); } catch { /* a failing reporter must not break the fail-open return */ }
    }
    return null; // fail open — a broken check must never block a legitimate reclaim
  }
}

module.exports = {
  listClaimEntries,
  readClaimBlob,
  writeClaimBlob,
  claimsBranchExists,
  ensureClaimsBranch,
  createBranchContentsApi,
  defaultGhApi,
  claimPath,
  classifyGhApiError,
  ghErrorText,
  refusalText,
  tombstoneInFlightPr,
  staleClaimInFlightPr,
  openPrListArgs,
  staleClaimRunId,
  matchStaleClaimPr,
  RUN_ID_SHAPE,
  OPEN_PR_LIST_LIMIT,
  isSameRepoPrUrl,
  casBackoffMs,
  defaultSleep,
  isWellFormedClaimContent,
  resolveRepoSlug,
  resolveRepoSlugOrThrow,
  createClaimReader,
};
