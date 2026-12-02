'use strict';
// The engine's GitHub module and its claim (#6384). Everything the engine says to GitHub goes through `github.api`,
// which runs `gh api` through the injected `exec` (plugin/bin/lib/engine-exec/exec.js) with the engine's own token in
// the child's environment; this file is the only one under plugin/bin/ that reads the keychain or names a token variable
// (tests/bin-lib/engine/credential-scan.test.js).
//  - Credential: the macOS keychain, service KEYCHAIN_SERVICE, read once through /usr/bin/security and cached in the
//    closure. The token is trimmed; an empty one is NoCredentialError. It is never logged, written, or put in an argv:
//    `gh` gets it as GH_TOKEN (github.com and *.ghe.com) or GH_ENTERPRISE_TOKEN (a server) in the child's env, `git` as
//    GIT_CONFIG_* env (gitEnv). A token, GH_HOST or GH_REPO in the ambient environment never reaches a child (the
//    `security` call included): the engine's own token goes only to the host `createGithub` was given (required, the
//    repository's resolved host; exposed as `github.host`), named on every `gh` call by `--hostname` and GH_HOST. Every
//    text this module returns or throws from a tool's output has the token (and its base64 header form) scrubbed first,
//    and `github.scrub` is there for a caller's own `git` output.
//  - ghOptions (repo-resolve.js) is not used: with no GH_HOST it probes the clone's origin by starting `git` outside
//    exec.js. Every call here names its repository in the path, so the probe has nothing to add.
//  - Reads (issue, defaultBranch, fileAtMain, listBranches) throw a named GithubError on a failed read; the caller
//    prints its one line, changes no state and writes no event.
//  - The claim is v6's blob (`claimPayload`) with ttlHours ENGINE_CLAIM_TTL_HOURS (one year): v6's `isStale` reads the
//    claim's own ttlHours, so a long build is never broken at 72 hours, and the cost is that an abandoned claim is
//    released by the engine (releaseClaim) or by hand, not by the clock. claim-store gets `{ ghApi: github.api }` and no
//    gitRunner: its git leg would use ambient git credentials.
//  - A live claim is the engine's own only when its runId is an engine run id of THIS issue and it is this machine's. The
//    blob's `machine` says which machine: the random id of the engine's folder (lock.js machineId), since a machine's name
//    changes with its network. `host` is that name, for people and v6's readers; it decides only for a claim with no
//    `machine` key (an earlier version's). A restarted engine mints a new run id, so an exact match never happens; every
//    v6 claim and an engine claim from another machine or for another issue is `claimed`, and releaseClaim leaves it
//    alone. Adopting an own claim puts the label back (idempotent).
const { run } = require('../engine-exec/exec');
const { oneLine, msOf } = require('./files');
const { claimPayload, releasePayload, classifyClaimBlob } = require('../issues/claims');
const {
  readClaimBlob, writeClaimBlob, ensureClaimsBranch, classifyGhApiError, ghErrorText,
} = require('../issues/claim-store');

const ENGINE_RUN_ID = /^\d{4}-\d{2}-\d{2}T\d{6}-engine-(\d+)$/;
const ENGINE_CLAIM_TTL_HOURS = 8760;
const KEYCHAIN_SERVICE = 'claude-tweaks-engine-github';
const SECURITY = '/usr/bin/security';
const IN_PROGRESS_LABEL = 'bot:in-progress';
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const AMBIENT = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST', 'GH_REPO'];
const HOST = /^[A-Za-z0-9.-]+(?::\d+)?$/;
const cloudHost = (h) => h.toLowerCase() === 'github.com' || h.toLowerCase().endsWith('.ghe.com');

// `text` replaces the whole message (the hub credential's lines name no keychain); `cause` says which credential failed,
// `agent` and `failedExpiresAt` are set only when given, and `noItem` marks a keychain with no item.
class NoCredentialError extends Error {
  constructor(detail, { text = null, cause = 'credential', agent, failedExpiresAt, noItem = false } = {}) {
    super(text !== null ? text : `no GitHub credential: ${detail}; keychain service ${KEYCHAIN_SERVICE}`);
    this.name = 'NoCredentialError';
    this.cause = cause;
    if (agent !== undefined) this.agent = agent;
    if (failedExpiresAt !== undefined) this.failedExpiresAt = failedExpiresAt;
    this.noItem = noItem;
  }
}

class GithubError extends Error {
  constructor(what, detail, { status = null, failure = null } = {}) {
    super(`${what}: ${detail}`);
    this.name = 'GithubError';
    this.status = status;
    this.failure = failure;
  }
}

// A run id for the engine's claim on issue `number`: `{ISO date}T{hhmmss}-engine-{number}` (UTC).
function mintRunId(number, now) {
  const d = new Date(msOf(now));
  const iso = d.toISOString();
  return `${iso.slice(0, 10)}T${iso.slice(11, 19).replace(/:/g, '')}-engine-${number}`;
}

function checkSlug(slug) {
  if (typeof slug !== 'string' || !SLUG.test(slug) || slug.split('/').some((p) => p === '.' || p === '..')) {
    throw new GithubError('repository', `${oneLine(JSON.stringify(slug))} is not owner/name`);
  }
}

const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

// exec: (file, args, opts) -> { code, signal, stdout, stderr, error } (engine-exec/exec.js's run).
// host: the repository's resolved host (required: 'github.com', 'acme.ghe.com' or a server's name); the token goes there only.
function createGithub({ exec: runTool = run, env = process.env, platform = process.platform, host } = {}) {
  if (typeof host !== 'string' || !HOST.test(host.trim())) throw new GithubError('host', `createGithub needs the repository's host (such as github.com), got ${oneLine(JSON.stringify(host))}`);
  host = host.trim();
  let cached = null;
  const defaults = new Map();

  function token() {
    if (cached !== null) return cached;
    if (platform !== 'darwin') throw new NoCredentialError(`the keychain is read on macOS only, this is ${oneLine(platform)}`);
    const r = runTool(SECURITY, ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], { env: cleanEnv() });
    const value = r.code === 0 ? String(r.stdout || '').trim() : '';
    if (!value) {
      if (r.code === 44) throw new NoCredentialError('the keychain has no item');
      throw new NoCredentialError(r.code === 0 ? 'the keychain item holds an empty value' : `the keychain could not be read (${oneLine(r.error || `exit ${r.code}`)})`);
    }
    cached = value;
    return cached;
  }

  const secrets = () => (cached === null ? [] : [cached, encodeURIComponent(cached), Buffer.from(`x-access-token:${cached}`).toString('base64')]);
  const scrub = (t) => secrets().reduce((acc, s) => acc.split(s).join('***'), String(t === undefined || t === null ? '' : t));

  function cleanEnv() {
    const out = { ...env };
    for (const k of AMBIENT) delete out[k];
    return out;
  }

  function ghEnv() {
    const t = token();
    return { ...cleanEnv(), [cloudHost(host) ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN']: t, GH_HOST: host, GH_PROMPT_DISABLED: '1' };
  }

  // The env for one `git` call (a clone, fetch or push of https://{host}/...): no ambient GIT_* variable survives; the
  // token is an extra header scoped to the host, credential.helper is emptied so a refusal cannot fall back to the
  // maintainer's own credentials, and nothing prompts. Nothing in a config file or an argv.
  function gitEnv() {
    const t = token();
    const out = {};
    for (const [k, v] of Object.entries(cleanEnv())) if (!k.startsWith('GIT_')) out[k] = v;
    return {
      ...out,
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: `http.https://${host}/.extraheader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${t}`).toString('base64')}`,
      GIT_CONFIG_KEY_1: 'credential.helper',
      GIT_CONFIG_VALUE_1: '',
      GIT_TERMINAL_PROMPT: '0',
    };
  }

  // One `gh api` call, its texts scrubbed: -> { ok, error, stdout, stderr }.
  function exchange(args) {
    const r = runTool('gh', ['api', '--hostname', host, ...args], { env: ghEnv() });
    return { ok: r.code === 0 && !r.error, error: scrub(r.error || ''), stdout: scrub(r.stdout), stderr: scrub(r.stderr) };
  }

  const ghFailure = (r) => ({ code: r.error === 'ENOENT' ? 'ENOENT' : undefined, message: r.error, stderr: r.stderr, stdout: r.stdout });

  // -> { stdout, failure, status, error? } as claim-store's defaultGhApi, through the injected exec.
  function api(args) {
    const r = exchange(args);
    if (r.ok) return { stdout: r.stdout, failure: null, status: null };
    const err = ghFailure(r);
    const { failure, status } = classifyGhApiError(err);
    return { stdout: null, failure, status, error: ghErrorText(err) };
  }

  const refused = (what, r) => new GithubError(what, oneLine(r.error || r.failure || `HTTP ${r.status}`), { status: r.status, failure: r.failure });

  function must(what, args, { allow404 = false } = {}) {
    const r = api(args);
    if (allow404 && r.status === 404) return null;
    if (r.failure || r.status) throw refused(what, r);
    return r.stdout;
  }

  function parse(what, out) {
    try { return JSON.parse(out); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
  }

  const ISSUE_QUERY = 'query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ number title body state labels(first:100){ nodes{ name } } parent{ number } subIssues(first:1){ totalCount } blockedBy(first:25){ totalCount nodes{ number state repository{ nameWithOwner } } } } } }';

  // Why a graphql call failed. gh exits 1 for a GraphQL error and prints the whole answer on stdout, the issue's own title
  // and body among it, so stdout is never searched as text: its error entries decide. NOT_FOUND at exactly
  // repository,issue is a number that is no issue (a pull request's included), NOT_FOUND at exactly repository a
  // repository the token cannot see; any other entry, a partial one included, is a failed read. Only when stdout holds no
  // error entry is gh's own line on stderr read as text.
  function issueFailure(what, r) {
    let errs = [];
    try { const b = JSON.parse(r.stdout); if (b && Array.isArray(b.errors)) errs = b.errors.filter((e) => e && typeof e === 'object'); } catch { /* no JSON on stdout */ }
    const notFoundAt = (...p) => errs.some((e) => e.type === 'NOT_FOUND' && Array.isArray(e.path) && e.path.length === p.length && e.path.every((x, k) => x === p[k]));
    const noIssue = () => new GithubError(what, 'GitHub has no such issue (a pull request number is not an issue)', { status: 404 });
    const noRepo = () => new GithubError(what, 'the repository was not found, or is not visible to the engine\'s token', { failure: 'repository-not-found' });
    if (errs.length) {
      if (notFoundAt('repository', 'issue')) return noIssue();
      if (notFoundAt('repository')) return noRepo();
      const denied = errs.some((e) => e.type === 'FORBIDDEN' || e.type === 'INSUFFICIENT_SCOPES');
      const said = errs.map((e) => e.message).filter((m) => typeof m === 'string').join('; ');
      return new GithubError(what, oneLine(said || r.error), { failure: denied ? 'permission-denied' : 'network-failure' });
    }
    if (/Could not resolve to an Issue with the number/.test(r.stderr)) return noIssue();
    if (/Could not resolve to a Repository/.test(r.stderr)) return noRepo();
    const err = { ...ghFailure(r), stdout: '' };
    const { failure, status } = classifyGhApiError(err);
    // an endpoint-level 404 (a wrong but well-formed host) is no proof the issue is missing: a failed read
    if (status === 404) return new GithubError(what, oneLine(ghErrorText(err) || r.error), { failure: 'network-failure' });
    return new GithubError(what, oneLine(ghErrorText(err) || r.error), { status, failure });
  }

  // -> { number, title, body, state: 'OPEN' | 'CLOSED', labels: [names], parent: number | null, subIssues: count,
  //      blockedBy: { nodes: [{ number, state, repository: { nameWithOwner } }], totalCount } }
  // `blockedBy` has the native shape record-dependencies.js reads; totalCount above nodes.length is a partial list.
  function issue(slug, number) {
    checkSlug(slug);
    const what = `issue ${slug}#${number}`;
    const [owner, name] = slug.split('/');
    const r = exchange(['graphql', '-f', `query=${ISSUE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${Number(number)}`]);
    if (!r.ok) throw issueFailure(what, r);
    const data = parse(what, r.stdout);
    const i = data && data.data && data.data.repository && data.data.repository.issue;
    if (!i) throw new GithubError(what, 'GitHub answered without the issue'); // exit 0, no issue and no error entry: not proof it is missing
    const nodes = i.blockedBy && Array.isArray(i.blockedBy.nodes) ? i.blockedBy.nodes : [];
    return {
      number: i.number,
      title: String(i.title || ''),
      body: String(i.body || ''),
      state: i.state,
      labels: ((i.labels && i.labels.nodes) || []).map((l) => l.name),
      parent: i.parent && Number.isInteger(i.parent.number) ? i.parent.number : null,
      subIssues: i.subIssues && Number.isInteger(i.subIssues.totalCount) ? i.subIssues.totalCount : 0,
      blockedBy: { nodes, totalCount: i.blockedBy && Number.isInteger(i.blockedBy.totalCount) ? i.blockedBy.totalCount : nodes.length },
    };
  }

  // The repository's default branch, resolved once per repository per engine process.
  function defaultBranch(slug) {
    checkSlug(slug);
    if (defaults.has(slug)) return defaults.get(slug);
    const out = String(must(`default branch of ${slug}`, [`repos/${slug}`, '-q', '.default_branch'])).trim();
    if (!out) throw new GithubError(`default branch of ${slug}`, 'GitHub reported none');
    defaults.set(slug, out);
    return out;
  }

  // -> { text, sha7 } | null when the file is not on the default branch. sha7 is the first 7 characters of the blob id.
  function fileAtMain(slug, filePath) {
    checkSlug(slug);
    const what = oneLine(`${typeof filePath === 'string' ? filePath : JSON.stringify(filePath)} at ${slug}`);
    if (typeof filePath !== 'string' || filePath.split('/').some((s) => s === '' || s === '.' || s === '..')) {
      throw new GithubError(what, 'is not a path inside the repository (empty, ., .. and leading / segments are refused)');
    }
    const branch = defaultBranch(slug);
    const out = must(what, [`repos/${slug}/contents/${encodePath(filePath)}?ref=${encodeURIComponent(branch)}`], { allow404: true });
    if (out === null) return null;
    const j = parse(what, out);
    if (!j || j.type !== 'file') throw new GithubError(what, 'is not a file');
    if (j.encoding !== 'base64' || typeof j.content !== 'string' || typeof j.sha !== 'string') throw new GithubError(what, 'GitHub did not return its content (too large?)');
    return { text: Buffer.from(j.content, 'base64').toString('utf8'), sha7: j.sha.slice(0, 7) };
  }

  // Branch names (without refs/heads/) that start with `prefix`.
  function listBranches(slug, prefix) {
    checkSlug(slug);
    const out = must(`branches of ${slug}`, [`repos/${slug}/git/matching-refs/heads/${encodePath(prefix)}`, '--paginate', '-q', '.[].ref']);
    return String(out).split('\n').map((l) => l.trim()).filter(Boolean).map((r) => r.replace(/^refs\/heads\//, ''));
  }

  return { host, token, api, gitEnv, scrub, issue, defaultBranch, fileAtMain, listBranches };
}

const failed = (r, { allow404 = false } = {}) => r.failure !== null || (r.status !== null && !(allow404 && r.status === 404));
const why = (r) => oneLine(r.error || r.failure || `HTTP ${r.status}`);

// Add the in-progress label; called at the claim and again at each resume of the item. -> { ok: true } | { ok: false, detail }
function ensureLabel({ github, slug, number }) {
  checkSlug(slug);
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${number}/labels`, '-f', `labels[]=${IN_PROGRESS_LABEL}`]);
  return failed(r) ? { ok: false, detail: `label ${IN_PROGRESS_LABEL}: ${why(r)}` } : { ok: true };
}

function postComment({ github, slug, number, body }) {
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${number}/comments`, '-f', `body=${body}`]);
  return failed(r) ? { ok: false, detail: `comment: ${why(r)}` } : { ok: true };
}

const isOwnRunId = (runId, number) => {
  const m = typeof runId === 'string' ? ENGINE_RUN_ID.exec(runId) : null;
  return m !== null && Number(m[1]) === Number(number);
};

// The one rule for "this live claim is the engine's own": an engine run id of this issue, minted on this machine (its id
// when the claim has one, else its name).
const isMine = (blob, number, { host, machine }) => {
  const [theirs, ours] = 'machine' in blob ? [blob.machine, machine] : [blob.host, host];
  return isOwnRunId(blob.runId, number) && typeof ours === 'string' && ours !== '' && theirs === ours;
};

// What the claim blob says now, writing nothing. -> { state: 'absent' | 'own' | 'foreign' | 'unreadable', detail, ... }
// A tombstone or a stale claim is `absent` (reclaimable, with `kind` and the blob's `sha` for the conditional write);
// `unreadable` is a failed read (`transport: true`) or a blob that does not parse (a claim nobody may break).
function readClaim({ github, slug, number, host, machine, now }) {
  checkSlug(slug);
  const r = readClaimBlob({ ghApi: github.api }, slug, number);
  if (r.failure) return { state: 'unreadable', transport: true, detail: `reading the claim failed (${oneLine(r.failure)})` };
  if (r.absent) return { state: 'absent', kind: 'absent', sha: null, content: null, detail: 'no claim' };
  const c = classifyClaimBlob(r.content, msOf(now));
  if (c.state === 'tombstone' || c.state === 'stale') return { state: 'absent', kind: c.state, sha: r.sha, content: r.content, detail: `the earlier claim is ${c.state}` };
  if (c.state === 'unreadable') return { state: 'unreadable', transport: false, detail: 'the claim blob does not parse' };
  const blob = JSON.parse(r.content);
  if (isMine(blob, number, { host, machine })) return { state: 'own', detail: `an engine claim of this machine (${oneLine(blob.runId)})`, runId: blob.runId };
  return { state: 'foreign', detail: `claimed by run ${oneLine(blob.runId)}` };
}

// -> { ok: true, adopted?: true, labelFailed?: detail } | { ok: false, reason: 'claimed' | 'transport', detail }
// A thrown NoCredentialError is not a result: it is the setup's fault and propagates.
function claimIssue({ github, slug, number, runId, now, host, machine }) {
  checkSlug(slug);
  const t = msOf(now);
  const [owner, repo] = slug.split('/');
  const seen = readClaim({ github, slug, number, host, machine, now: t });
  if (seen.state === 'own') {
    const label = ensureLabel({ github, slug, number }); // a restart can have lost it; no new blob, no second comment
    return label.ok ? { ok: true, adopted: true } : { ok: true, adopted: true, labelFailed: label.detail };
  }
  if (seen.state === 'foreign') return { ok: false, reason: 'claimed', detail: seen.detail };
  if (seen.state === 'unreadable') return { ok: false, reason: seen.transport ? 'transport' : 'claimed', detail: seen.detail };
  const payload = claimPayload({ issueNumber: number, runId, ttlHours: ENGINE_CLAIM_TTL_HOURS, host, machine, owner, repo, now: t });
  const deps = { ghApi: github.api };
  const write = () => writeClaimBlob(deps, slug, number, {
    content: payload.fileContent,
    sha: seen.kind === 'absent' ? undefined : seen.sha,
    createOnly: seen.kind === 'absent',
    expectedContent: seen.content,
    message: `Claim #${number} for ${runId}`,
  });
  let w = write();
  if (w.branchMissing) {
    const made = ensureClaimsBranch(deps, slug);
    if (!made.ok) return { ok: false, reason: 'transport', detail: `the claims branch does not exist and could not be created: ${oneLine(made.reason)}` };
    w = write();
  }
  if (!w.ok) {
    if (w.conflict) return { ok: false, reason: 'claimed', detail: 'another claim landed first' };
    if (w.branchMissing) return { ok: false, reason: 'transport', detail: 'the claims branch is missing' };
    return { ok: false, reason: 'transport', detail: `writing the claim failed (${oneLine(w.failure || (w.secondaryRateLimit ? 'secondary-rate-limit' : 'unknown'))})` };
  }
  // The blob is the lock; the label and the comment come after it and never undo it.
  const problems = [ensureLabel({ github, slug, number }), postComment({ github, slug, number, body: payload.commentBody })].filter((x) => !x.ok).map((x) => x.detail);
  return problems.length ? { ok: true, labelFailed: problems.join('; ') } : { ok: true };
}

// Writes the tombstone (conditional on the blob's current sha) and removes the label. Never throws: the failures are
// returned, and a failed tombstone names the one-year TTL, which is all that is left to expire the claim.
// -> { ok: true, labelFailed?: detail } | { ok: false, detail }
// `host` and `machine` are this machine's name and id, as for claimIssue: a live claim is released only when it is this
// machine's engine claim.
function releaseClaim({ github, slug, number, runId, reason, now, host, machine }) {
  const stuck = (d) => ({ ok: false, detail: `${d}; the claim stays until released by hand or its ${ENGINE_CLAIM_TTL_HOURS}-hour TTL ends` });
  try {
    checkSlug(slug);
    const [owner, repo] = slug.split('/');
    const r = readClaimBlob({ ghApi: github.api }, slug, number);
    if (r.failure) return stuck(`reading the claim failed (${oneLine(r.failure)})`);
    const problems = [];
    if (!r.absent) {
      let blob = null;
      try { blob = JSON.parse(r.content); } catch { /* stays null */ }
      if (blob === null || typeof blob !== 'object' || Array.isArray(blob)) return stuck('the claim blob does not parse');
      if (blob.released !== true) {
        if (!isMine(blob, number, { host, machine })) return stuck(`the claim is not the engine's (run ${oneLine(blob.runId)})`);
        const p = releasePayload({ issueNumber: number, runId, reason, owner, repo, now: msOf(now) });
        const w = writeClaimBlob({ ghApi: github.api }, slug, number, { content: p.tombstoneContent, sha: r.sha, expectedContent: r.content, message: `Release #${number} for ${runId}` });
        if (!w.ok) return stuck(w.conflict ? 'the claim changed under the release' : `writing the tombstone failed (${oneLine(w.failure || 'unknown')})`);
        const c = postComment({ github, slug, number, body: p.commentBody });
        if (!c.ok) problems.push(c.detail);
      }
    }
    const d = github.api(['--method', 'DELETE', `repos/${slug}/issues/${number}/labels/${encodeURIComponent(IN_PROGRESS_LABEL)}`]);
    if (failed(d, { allow404: true })) problems.push(`label ${IN_PROGRESS_LABEL}: ${why(d)}`);
    return problems.length ? { ok: true, labelFailed: problems.join('; ') } : { ok: true };
  } catch (err) {
    return stuck(oneLine(err && err.message));
  }
}

module.exports = {
  ENGINE_RUN_ID, ENGINE_CLAIM_TTL_HOURS, KEYCHAIN_SERVICE, IN_PROGRESS_LABEL,
  NoCredentialError, GithubError, checkSlug, encodePath, createGithub, mintRunId, readClaim, claimIssue, releaseClaim, ensureLabel,
};
