'use strict';
// The engine's GitHub module and its claim (#6384). Everything the engine says to GitHub goes through `github.api`,
// which runs `gh api` through the injected `exec` (plugin/bin/lib/engine-exec/exec.js) with the engine's own token in
// the child's environment; this file is the only one under plugin/bin/ that reads the keychain or names a token variable
// (tests/bin-lib/engine/credential-scan.test.js).
//  - Credential (#6457): picked before every call, as github-identity.json in the engine's folder says (identity.js). The
//    keychain (no identity file, or a client made with no `dir`): service KEYCHAIN_SERVICE, read through
//    /usr/bin/security once per process (KEYCHAIN_READ), trimmed, an empty one NoCredentialError. The hub: the
//    token file of the client's one repository, read on every call and held by the client no longer than that call (the
//    process keeps it only in the scrub's set); a refusal is
//    NoCredentialError with identity.js's words, thrown before any child starts. A client names its repository (`slug`)
//    and refuses a call that names another, which goes through `github.for(other)`. The token is never
//    logged, written, or put in an argv:
//    `gh` gets it as GH_TOKEN (github.com and *.ghe.com) or GH_ENTERPRISE_TOKEN (a server) in the child's env, `git` as
//    GIT_CONFIG_* env (gitEnv). A token, GH_HOST or GH_REPO in the ambient environment never reaches a child (the
//    `security` call included): the engine's own token goes only to the host `createGithub` was given (required, the
//    repository's resolved host; exposed as `github.host`), named on every `gh` call by `--hostname` and GH_HOST. Every
//    text this module returns or throws from a tool's output is scrubbed first of every token any client of this process
//    has read (and its encoded and base64 header forms), and `github.scrub` is there for a caller's own `git` output.
//  - ghOptions (repo-resolve.js) is not used: with no GH_HOST it probes the clone's origin by starting `git` outside
//    exec.js. Every call here names its repository in the path, so the probe has nothing to add.
//  - Reads (issue, defaultBranch, fileAtMain, listBranches) throw a named GithubError on a failed read; the caller
//    prints its one line, changes no state and writes no event.
//  - GitHub refusing the credential is NoCredentialError, thrown by `api` and `issue` (and by `checkGit` for a remote git
//    call): a 401, or a 403 whose gh line on stderr, or (`api` on a graphql call, and `issue`) whose FORBIDDEN error entry,
//    says exactly "Resource not accessible by integration" (never stdout's text, which can quote an issue). On the hub path
//    a 401 removes the token file while it still holds the refused token; on the keychain path nothing is removed
//    (credentialRefusal).
//  - Every call carries a name, a key of CALL_PERMISSIONS (the one of the six it needs). A 403 with all six held is the
//    defect line: it names the call, replays the refused REST call once with --include to read what GitHub says it needs
//    (X-Accepted-GitHub-Permissions), and the error carries `call` and `needs` (null when GitHub said nothing).
//  - The claim is v6's blob (`claimPayload`) with ttlHours ENGINE_CLAIM_TTL_HOURS (one year): v6's `isStale` reads the
//    claim's own ttlHours, so a long build is never broken at 72 hours, and the cost is that an abandoned claim is
//    released by the engine (releaseClaim) or by hand, not by the clock. claim-store gets `{ ghApi: claimStoreApi(github) }`
//    (its calls named) and no gitRunner: its git leg would use ambient git credentials.
//  - A live claim is the engine's own only when its runId is an engine run id of THIS issue and it is this machine's. The
//    blob's `machine` says which machine: the random id of the engine's folder (lock.js machineId), since a machine's name
//    changes with its network. `host` is that name, for people and v6's readers; it decides only for a claim with no
//    `machine` key (an earlier version's). A restarted engine mints a new run id, so an exact match never happens; every
//    v6 claim and an engine claim from another machine or for another issue is `claimed`, and releaseClaim leaves it
//    alone. Adopting an own claim puts the label back (idempotent).
const nodePath = require('node:path');
const { run } = require('../engine-exec/exec');
const { oneLine, msOf, isoOf, hhmm, readText, engineVersion } = require('./files');
const identity = require('./identity');
const paths = require('./paths');
const { claimPayload, releasePayload, classifyClaimBlob, engineClaimCommitMessage } = require('../issues/claims');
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
// `agent` and `failedExpiresAt` are set only when given, `noItem` marks a keychain with no item, and `refused` marks GitHub
// refusing a token the engine read (a 401 or the integration 403), not a token that could not be read; `status` is that
// refusal's HTTP status (401 or 403), null otherwise.
class NoCredentialError extends Error {
  constructor(detail, { text = null, cause = 'credential', agent, failedExpiresAt, noItem = false, refused = false, status = null } = {}) {
    super(text !== null ? text : `no GitHub credential: ${detail}; keychain service ${KEYCHAIN_SERVICE}`);
    this.name = 'NoCredentialError';
    this.cause = cause;
    if (agent !== undefined) this.agent = agent;
    if (failedExpiresAt !== undefined) this.failedExpiresAt = failedExpiresAt;
    this.noItem = noItem;
    this.refused = refused;
    this.status = status;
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

const ISSUE_QUERY = 'query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ number title body state author{ login } labels(first:100){ nodes{ name } } parent{ number title body } subIssues(first:1){ totalCount } blockedBy(first:25){ totalCount nodes{ number state repository{ nameWithOwner } } } } } }';

// A GraphQL issue node -> { number, title, body, state, author, labels: [names], parent, order, subIssues: count, blockedBy }; the one shape
// `readIssue` returns and the session's door client (dispatch/door-github.js) shares.
function shapeIssue(i) {
  const nodes = i.blockedBy && Array.isArray(i.blockedBy.nodes) ? i.blockedBy.nodes : [];
  return {
    number: i.number,
    title: String(i.title || ''),
    body: String(i.body || ''),
    state: i.state,
    author: i.author && typeof i.author.login === 'string' ? i.author.login : null,
    labels: ((i.labels && i.labels.nodes) || []).map((l) => l.name),
    parent: i.parent && Number.isInteger(i.parent.number) ? i.parent.number : null,
    order: i.parent && Number.isInteger(i.parent.number) ? { number: i.parent.number, title: String(i.parent.title || ''), body: String(i.parent.body || '') } : null,
    subIssues: i.subIssues && Number.isInteger(i.subIssues.totalCount) ? i.subIssues.totalCount : 0,
    blockedBy: { nodes, totalCount: i.blockedBy && Number.isInteger(i.blockedBy.totalCount) ? i.blockedBy.totalCount : nodes.length },
  };
}

// Every call the engine makes to GitHub, by name: the permission of the six (ENGINE_PERMISSIONS) it needs and at what level.
// `api(args, call)` and `gitEnv({ call })` take a key of this table; a name it does not hold is a CallNameError. A refusal
// names the call, so the line says which one the six do not cover. `keychainOnly` marks the one call only the keychain path makes.
// The levels follow GitHub's fine-grained permission table for each endpoint. Three rows look odd and are right: the squash
// merge is `contents: write` on purpose (GitHub asks for it, not pull_requests), and a commenter's permission and the branch
// rule and ruleset reads are `metadata: read`.
const entry = (permission, level, keychainOnly) => Object.freeze({ permission, level, ...(keychainOnly ? { keychainOnly: true } : {}) });
const CALL_PERMISSIONS = Object.freeze({
  "read the engine's own account": entry('metadata', 'read', true),
  'read an issue': entry('issues', 'read'),
  'read the state of an issue': entry('issues', 'read'),
  'read whether a blocking part is merged': entry('pull_requests', 'read'), // its answer is pull request facts
  'list the parts of an order': entry('issues', 'read'),
  'list open issues': entry('issues', 'read'),
  'read the grant history': entry('issues', 'read'),
  'read the labels of an issue': entry('issues', 'read'),
  'read the history of an issue': entry('issues', 'read'),
  'read the comments of an issue': entry('issues', 'read'),
  'list issues': entry('issues', 'read'),
  'search issues': entry('issues', 'read'),
  'file an issue': entry('issues', 'write'),
  'comment on an issue': entry('issues', 'write'),
  'edit a comment': entry('issues', 'write'),
  'add a label': entry('issues', 'write'),
  'create a label': entry('issues', 'write'),
  'edit the body of an issue': entry('issues', 'write'),
  'remove a label': entry('issues', 'write'),
  'reopen an issue': entry('issues', 'write'),
  'close an issue': entry('issues', 'write'),
  'find an open pull request': entry('pull_requests', 'read'),
  'find a merged pull request': entry('pull_requests', 'read'),
  'read a pull request': entry('pull_requests', 'read'),
  'list the files of a pull request': entry('pull_requests', 'read'),
  'list open pull requests': entry('pull_requests', 'read'),
  'read a file at a commit': entry('contents', 'read'),
  'read a commit': entry('contents', 'read'),
  'read the diff of a pull request': entry('pull_requests', 'read'),
  'find the pull request of a commit': entry('pull_requests', 'read'),
  'find the pull requests that close an issue': entry('pull_requests', 'read'),
  'open a pull request': entry('pull_requests', 'write'),
  'close a pull request': entry('pull_requests', 'write'),
  'squash merge a pull request': entry('contents', 'write'),
  'read the repository': entry('metadata', 'read'),
  'read a file on a branch': entry('contents', 'read'),
  'write a file on a branch': entry('contents', 'write'),
  'list branches': entry('contents', 'read'),
  'read a branch head': entry('contents', 'read'),
  'create a branch': entry('contents', 'write'),
  'delete a branch': entry('contents', 'write'),
  'read the claim': entry('contents', 'read'),
  'write the claim': entry('contents', 'write'),
  'read the claims branch': entry('contents', 'read'),
  'read the history of a file on main': entry('contents', 'read'),
  'search closed issues and their closing pull requests': entry('pull_requests', 'read'), // its answer is pull request facts
  'list releases': entry('contents', 'read'),
  'list the runs of a workflow': entry('actions', 'read'),
  'compare two commits': entry('contents', 'read'),
  'find the CI runs of a commit': entry('actions', 'read'),
  'read the result of a named job': entry('actions', 'read'),
  'read the output of a failing job': entry('actions', 'read'),
  "read a commenter's permission": entry('metadata', 'read'),
  'list the repositories a token sees': entry('metadata', 'read'),
  'read a branch': entry('metadata', 'read'),
  'read the rules of a branch': entry('metadata', 'read'),
  'read a ruleset': entry('metadata', 'read'),
  'git clone': entry('contents', 'read'),
  'git fetch': entry('contents', 'read'),
  'git ls-remote': entry('contents', 'read'),
  'git push': entry('contents', 'write'),
});
const GIT_CALLS = Object.freeze(['git clone', 'git fetch', 'git ls-remote', 'git push']);

class CallNameError extends Error {
  constructor(call, detail = 'is not a call the engine\'s table holds') {
    super(`call name ${oneLine(JSON.stringify(call))} ${detail}`);
    this.name = 'CallNameError';
  }
}

// Whether `actor` (a login, or { login }) is the engine itself, given the engine's own login `mine`. On the hub path GitHub
// spells an app's one login three ways (`name[bot]`, `name`, `app/name`), so both are brought to `name`; the keychain path
// is a user account, compared exactly.
function isEngineLogin(mine, actor, source) {
  const theirs = typeof actor === 'string' ? actor : (actor && typeof actor.login === 'string' ? actor.login : '');
  if (typeof mine !== 'string' || mine === '' || theirs === '') return false;
  if (source !== 'hub') return mine === theirs;
  const bare = (l) => l.replace(/^app\//, '').replace(/\[bot\]$/, '');
  return bare(mine) === bare(theirs);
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

// The error entries of a failed gh graphql call's stdout (gh prints the whole answer there): [] when stdout holds no JSON errors.
function errorEntries(stdout) {
  try { const b = JSON.parse(stdout); if (b && Array.isArray(b.errors)) return b.errors.filter((e) => e && typeof e === 'object'); } catch { /* no JSON on stdout */ }
  return [];
}
// Whether one entry is NOT_FOUND at exactly the path `p` (repository,issue: a number that is no issue; repository: one the token cannot see).
const hasNotFoundAt = (errs, ...p) => errs.some((e) => e.type === 'NOT_FOUND' && Array.isArray(e.path) && e.path.length === p.length && e.path.every((x, k) => x === p[k]));

const ghFailure = (r) => ({ code: r.error === 'ENOENT' ? 'ENOENT' : undefined, message: r.error, stderr: r.stderr, stdout: r.stdout });

// Why a graphql call failed (shared with dispatch/door-github.js, #7013; r is { stdout, stderr, error }). gh exits 1 for a GraphQL error and prints the whole answer on stdout, the issue's own title
// and body among it, so stdout is never searched as text: its error entries decide. NOT_FOUND at exactly
// repository,issue is a number that is no issue (a pull request's included), NOT_FOUND at exactly repository a
// repository the token cannot see; any other entry, a partial one included, is a failed read. Only when stdout holds no
// error entry is gh's own line on stderr read as text.
function issueFailure(what, r) {
  const errs = errorEntries(r.stdout);
  const notFoundAt = (...p) => hasNotFoundAt(errs, ...p);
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

// The REST reads createGithub and dispatch/door-github.js (#7013) share; each caller checks the slug first.
// A read's result `r` ({ stdout, failure, status, error? }): a failed read is a value, made a GithubError here.
const refusedRead = (what, r) => new GithubError(what, oneLine(r.error || r.failure || `HTTP ${r.status}`), { status: r.status, failure: r.failure });

// -> stdout, or null for a 404 under allow404; any other failed read throws. Each client's own must makes the call.
function settleRead(what, r, { allow404 = false } = {}) {
  if (allow404 && r.status === 404) return null;
  if (r.failure || r.status) throw refusedRead(what, r);
  return r.stdout;
}

function parseRead(what, out) {
  try { return JSON.parse(out); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
}

// The repository's default branch through `read(what, args)` (a client's must), kept in the `defaults` map per slug.
function readDefaultBranch(read, defaults, slug) {
  if (defaults.has(slug)) return defaults.get(slug);
  const out = String(read(`default branch of ${slug}`, [`repos/${slug}`, '-q', '.default_branch'])).trim();
  if (!out) throw new GithubError(`default branch of ${slug}`, 'GitHub reported none');
  defaults.set(slug, out);
  return out;
}

// The read both file readers start with: the path check, the contents URL at the default branch and the allow404 read -> { what, j } | null when
// the file is not on the default branch. `tagged`: the path refusal carries `refusal: 'path'` (the size reader's, which the door counts as no size).
function contentsAtMain(read, defaultBranch, slug, filePath, tagged) {
  const what = oneLine(`${typeof filePath === 'string' ? filePath : JSON.stringify(filePath)} at ${slug}`);
  if (typeof filePath !== 'string' || filePath.split('/').some((s) => s === '' || s === '.' || s === '..')) {
    const err = new GithubError(what, 'is not a path inside the repository (empty, ., .. and leading / segments are refused)');
    throw tagged ? Object.assign(err, { refusal: 'path' }) : err;
  }
  const branch = defaultBranch(slug);
  const out = read(what, [`repos/${slug}/contents/${encodePath(filePath)}?ref=${encodeURIComponent(branch)}`], { allow404: true });
  if (out === null) return null;
  return { what, j: parseRead(what, out) };
}

// -> { text, sha7 } | null when the file is not on the default branch. sha7 is the first 7 characters of the blob id.
// `read(what, args, opts)` is a client's must; `defaultBranch(slug)` is the caller's.
function readFileAtMain(read, defaultBranch, slug, filePath) {
  const got = contentsAtMain(read, defaultBranch, slug, filePath, false);
  if (got === null) return null;
  const { what, j } = got;
  if (!j || j.type !== 'file') throw new GithubError(what, 'is not a file');
  if (j.encoding !== 'base64' || typeof j.content !== 'string' || typeof j.sha !== 'string') throw new GithubError(what, 'GitHub did not return its content (too large?)');
  return { text: Buffer.from(j.content, 'base64').toString('utf8'), sha7: j.sha.slice(0, 7) };
}

// -> { size: integer | null } | null when the file is not on the default branch. The contents API's size field, never the text:
// GitHub leaves the content out of a large file's answer but still reports its size. Same path check and read as readFileAtMain.
function readSizeAtMain(read, defaultBranch, slug, filePath) {
  const got = contentsAtMain(read, defaultBranch, slug, filePath, true);
  if (got === null) return null;
  const { what, j } = got;
  if (!j || Array.isArray(j) || j.type !== 'file') throw Object.assign(new GithubError(what, 'is not a file'), { refusal: 'not-file' }); // `refusal`: the two answers a reader may count as no size (the door); any other GithubError is a failed read
  return { size: Number.isInteger(j.size) ? j.size : null };
}

const cleanEnvOf = (env) => {
  const out = { ...env };
  for (const k of AMBIENT) delete out[k];
  return out;
};

// Every token any client of this process has read, so that every client's scrub hides each of them (a token file replaced
// between two calls leaves the first token in text a caller may still print).
const READ_TOKENS = new Set();
function scrubText(t) {
  const secrets = [...READ_TOKENS].flatMap((s) => [s, encodeURIComponent(s), Buffer.from(`x-access-token:${s}`).toString('base64')]);
  secrets.sort((a, b) => b.length - a.length);
  return secrets.reduce((acc, s) => acc.split(s).join('***'), String(t === undefined || t === null ? '' : t));
}

// The repository a `gh api` argument list names: the owner/name of the first argument that starts with `repos/` or
// `/repos/` (gh accepts the leading slash; every argument is scanned, so a flag's value such as `--method POST` is never
// taken for the path), else a graphql call's owner= and name= fields, else null.
function repoOfArgs(args) {
  const list = Array.isArray(args) ? args.map(String) : [];
  const rest = list.find((a) => a.startsWith('repos/') || a.startsWith('/repos/'));
  if (rest !== undefined) {
    const m = /^\/?repos\/([^/?#]+)\/([^/?#]+)/.exec(rest);
    return m ? `${m[1]}/${m[2]}` : null;
  }
  if (!list.includes('graphql')) return null;
  const fields = {};
  for (let i = 0; i < list.length - 1; i++) {
    if (list[i] !== '-f' && list[i] !== '-F') continue;
    const m = /^(owner|name)=(.*)$/s.exec(list[i + 1]);
    if (m) fields[m[1]] = m[2];
    i++;
  }
  return fields.owner !== undefined && fields.name !== undefined ? `${fields.owner}/${fields.name}` : null;
}

const NO_REPOSITORY_TEXT = 'the GitHub call names no repository, and a token from the hub is good for one repository only';

// The keychain's token, read once per process (spec: "read once per process, as today"), however many clients and routers
// the process makes. Keyed by the `exec` the reads go through: the engine has one, and a test's fake exec is its own process.
// A failed read caches nothing.
const KEYCHAIN_READ = new WeakMap();

// exec: (file, args, opts) -> { code, signal, stdout, stderr, error } (engine-exec/exec.js's run).
// host: the repository's resolved host (required: 'github.com', 'acme.ghe.com' or a server's name); the token goes there only.
// slug: the one repository this client calls (null: any, and on the hub path none). dir: the engine's folder, whose
// github-identity.json picks the token on every call; null is the keychain, as before the hub.
// onCall(call, outcome): told after every named call, outcome 'ok', 'refused' (NoCredentialError) or 'failed'.
function createGithub({ exec: runTool = run, env = process.env, platform = process.platform, host, slug = null, dir = null, now = () => new Date(), onCall = () => {} } = {}) {
  if (typeof host !== 'string' || !HOST.test(host.trim())) throw new GithubError('host', `createGithub needs the repository's host (such as github.com), got ${oneLine(JSON.stringify(host))}`);
  host = host.trim();
  if (slug !== null) checkSlug(slug);
  let cachedLogin = null;
  const defaults = new Map();
  const siblings = new Map();

  function keychainToken() {
    if (KEYCHAIN_READ.has(runTool)) return KEYCHAIN_READ.get(runTool);
    if (platform !== 'darwin') throw new NoCredentialError(`the keychain is read on macOS only, this is ${oneLine(platform)}`);
    const r = runTool(SECURITY, ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], { env: cleanEnv() });
    const value = r.code === 0 ? String(r.stdout || '').trim() : '';
    if (!value) {
      if (r.code === 44) throw new NoCredentialError('the keychain has no item', { noItem: true });
      throw new NoCredentialError(r.code === 0 ? 'the keychain item holds an empty value' : `the keychain could not be read (${oneLine(r.error || `exit ${r.code}`)})`);
    }
    READ_TOKENS.add(value);
    KEYCHAIN_READ.set(runTool, value);
    return value;
  }

  const source = () => (dir === null ? 'keychain' : identity.read(dir).source);

  // The token for one call: -> { source, token, login, expiresAt, permissions, missing } (the keychain's: login, expiresAt
  // and permissions null, missing []). The hub's is read from its file every time and held by no one but the caller of
  // this one call.
  function pick() {
    if (source() === 'keychain') return { source: 'keychain', token: keychainToken(), login: null, expiresAt: null, permissions: null, missing: [] };
    if (platform !== 'darwin') throw new NoCredentialError(null, { text: `no GitHub credential: the engine uses a GitHub token on macOS only, this is ${oneLine(platform)}` });
    if (slug === null) throw new NoCredentialError(null, { text: NO_REPOSITORY_TEXT });
    const r = identity.tokenFor(dir, { host, slug, now: now() });
    if (r.none) throw new NoCredentialError(null, { text: r.none.text, agent: r.none.agent, failedExpiresAt: r.none.expiresAt });
    READ_TOKENS.add(r.token);
    return { source: 'hub', token: r.token, login: r.login, expiresAt: r.expiresAt, permissions: r.permissions, missing: r.missing };
  }

  // GitHub refused the picked token: a 401, or the integration 403. -> the NoCredentialError to throw. On the hub path a
  // 401 removes the token file while it still holds the refused token (a newer one the agent wrote meanwhile stays; a
  // removal that fails leaves the file and is said, the fault the same); a 403 leaves the file. `what` names the call.
  // Why removeIfHolds left the file: it is gone, holds no token the engine can read, or holds another token (read again,
  // so a file replaced in between is said as what it is now).
  function keptFile() {
    let text = null;
    try { text = readText(paths.tokenFile(dir, host, slug)); } catch { text = ''; }
    if (text === null) return 'The token file is already gone; cc-router\'s agent brings a new one on its next pass.';
    let held;
    try { held = JSON.parse(text).token; } catch { held = undefined; }
    if (typeof held !== 'string' || held === '') return 'The token file now holds no token the engine can read; cc-router\'s agent replaces it on its next pass.';
    return 'The token file already holds a newer one, which the next try uses.';
  }

  // What GitHub says the refused call needs, as "statuses: read": the call replayed once with --include, which prints the
  // response headers first. A refused call changed nothing on GitHub, so the replay is safe. No header, an empty one, or a
  // replay that throws or succeeds: null.
  function neededPermission(args) {
    if (!Array.isArray(args) || isGraphql(args)) return null; // GraphQL is answered at HTTP 200: the header is REST's only
    const kept = [];
    const given = args.map(String);
    for (let i = 0; i < given.length; i++) {
      if (given[i] === '--paginate' || given[i] === '--slurp') continue;
      if (given[i] === '-q' || given[i] === '--jq') { i++; continue; }
      kept.push(given[i]);
    }
    let r;
    try { r = exchange(['--include', ...kept]); } catch { return null; }
    if (r.ok) return null;
    const m = /^x-accepted-github-permissions:[ \t]*(.*)$/im.exec(r.stdout);
    const value = m ? m[1].replace(/=/g, ': ').trim() : '';
    return value === '' ? null : value;
  }

  function credentialRefusal({ status, picked, what, args }) {
    const at = hhmm(isoOf(now()));
    if (picked.source !== 'hub') {
      return new NoCredentialError(null, { text: `GitHub refused the keychain's fixed token (${KEYCHAIN_SERVICE}) at ${at} (${status}). Store a token GitHub accepts there; the step is tried again once the engine has been started again.`, refused: true, status });
    }
    let text;
    let defect = null;
    if (status === 401) {
      let removed = null;
      try { removed = identity.removeIfHolds(dir, { host, slug, token: picked.token }); } catch { /* the file stays; said below */ }
      const lead = `GitHub refused the token for ${slug} at ${at} (401).`;
      if (removed === true) text = `${lead} The engine removed that token file; cc-router's agent brings a new one on its next pass.`;
      else if (removed === false) text = `${lead} ${keptFile()}`;
      else text = `${lead} The engine could not remove that token file: removing it by hand brings a new one within a minute; otherwise cc-router's agent replaces it at its next renewal, within 30 minutes.`;
    } else if (picked.missing.length) {
      text = identity.missingText(slug, picked.missing);
    } else {
      const needs = neededPermission(args);
      defect = { call: oneLine(what), needs };
      text = `GitHub refused a call the six permissions do not cover (403, ${oneLine(what)}${needs === null ? '' : `; GitHub says it needs ${oneLine(needs)}`}). This is a defect of the engine: report it. The item waits at its checkpoint.`;
    }
    const error = new NoCredentialError(null, { text, agent: identity.agentWord(dir, slug, { now: now() }), failedExpiresAt: picked.expiresAt, refused: true, status });
    if (defect !== null) Object.assign(error, defect);
    return error;
  }

  const token = () => pick().token;
  const scrub = scrubText;

  // A call naming another repository than the client's is refused before anything starts, on both paths (AC21); another
  // repository's read goes through `for(other)`, whose keychain token is the same process-wide read.
  function mustBeMine(other) {
    if (slug !== null && other !== null && other !== slug) throw new GithubError('repository', `this client is for ${slug}; the call names ${oneLine(other)}`);
  }

  // A client like this one for repository `other` (this one for its own), made once: a read of another repository (admit's
  // `Blocked by owner/name#N`) goes through it, so on the hub path it carries that repository's token.
  function forSlug(other) {
    if (other === slug) return client;
    if (!siblings.has(other)) siblings.set(other, createGithub({ exec: runTool, env, platform, host, slug: other, dir, now, onCall }));
    return siblings.get(other);
  }

  function cleanEnv() {
    return cleanEnvOf(env);
  }

  function ghEnv(picked) {
    return { ...cleanEnv(), [cloudHost(host) ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN']: picked.token, GH_HOST: host, GH_PROMPT_DISABLED: '1' };
  }

  // The env for one `git` call (a clone, fetch or push of https://{host}/...): no ambient GIT_* variable survives; the
  // token is an extra header scoped to the host, credential.helper is emptied so a refusal cannot fall back to the
  // maintainer's own credentials, and nothing prompts. Nothing in a config file or an argv. `remote: false` (a call that
  // reaches no remote) picks no token and carries none. The pick goes back with the env as its non-enumerable `picked`,
  // which no child sees: the client keeps none.
  function gitEnv({ remote = true, call } = {}) {
    const out = {};
    for (const [k, v] of Object.entries(cleanEnv())) if (!k.startsWith('GIT_')) out[k] = v;
    if (!remote) return { ...out, GIT_TERMINAL_PROMPT: '0' };
    if (!GIT_CALLS.includes(call)) throw new CallNameError(call, 'is not one of the git network calls');
    const picked = { ...pick(), call };
    const e = {
      ...out,
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: `http.https://${host}/.extraheader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${picked.token}`).toString('base64')}`,
      GIT_CONFIG_KEY_1: 'credential.helper',
      GIT_CONFIG_VALUE_1: '',
      GIT_TERMINAL_PROMPT: '0',
    };
    Object.defineProperty(e, 'picked', { value: picked, enumerable: false });
    return e;
  }

  // One `gh api` call with the token picked for it, its texts scrubbed: -> { ok, error, stdout, stderr, picked }. `picked`
  // goes back to the caller of this one call, for credentialRefusal; the client keeps none.
  function exchange(args) {
    const picked = pick();
    const r = runTool('gh', ['api', '--hostname', host, ...args], { env: ghEnv(picked) });
    return { ok: r.code === 0 && !r.error, error: scrub(r.error || ''), stdout: scrub(r.stdout), stderr: scrub(r.stderr), picked };
  }

  // gh's own line for the integration 403, on stderr only: stdout can carry an issue's own text.
  const integrationRefused = (r) => /^gh: .*Resource not accessible by integration/m.test(r.stderr);

  // A name the table holds: else CallNameError (a call with no name included).
  function named(call) {
    if (call === undefined || !Object.hasOwn(CALL_PERMISSIONS, call)) throw new CallNameError(call);
  }

  // A graphql answer whose error entry is exactly the integration refusal.
  const forbiddenEntry = (stdout) => errorEntries(stdout).some((e) => e.type === 'FORBIDDEN' && e.message === 'Resource not accessible by integration');

  // Runs `body`, then tells onCall how the named call `call` went.
  function observed(call, body) {
    let outcome = 'failed';
    try {
      const r = body();
      outcome = r && (r.failure || r.status) ? 'failed' : 'ok';
      return r;
    } catch (err) {
      if (err && err.name === 'NoCredentialError') outcome = 'refused';
      throw err;
    } finally {
      try { onCall(call, outcome); } catch { /* an observer never changes the call's outcome */ }
    }
  }

  const isGraphql = (args) => Array.isArray(args) && args.map(String).includes('graphql');

  // -> { stdout, failure, status, error? } as claim-store's defaultGhApi, through the injected exec. A 401 and the
  // integration 403 are not a value: they throw NoCredentialError.
  function api(args, call) {
    named(call);
    return observed(call, () => {
      mustBeMine(repoOfArgs(args));
      const r = exchange(args);
      const forbidden = isGraphql(args) && forbiddenEntry(r.stdout);
      if (r.ok && !forbidden) return { stdout: r.stdout, failure: null, status: null };
      const err = ghFailure(r);
      let { failure, status } = classifyGhApiError(err);
      // a deleted issue answers 410: an answer (as a 404 is), not a failure to try again. claim-store has no 410 in its
      // classifier and claimStoreApi hands it the shape it always saw, so only this client's own callers see the answer.
      if (failure === 'network-failure' && /\(HTTP 410\)/.test(r.stderr)) { failure = null; status = 410; }
      // the 401 from gh's own line only: a GraphQL answer's stdout can quote an issue's text
      if (!r.ok && classifyGhApiError({ ...err, stdout: '' }).status === 401) throw credentialRefusal({ status: 401, picked: r.picked, what: call, args });
      if (forbidden || integrationRefused(r)) throw credentialRefusal({ status: 403, picked: r.picked, what: call, args });
      return { stdout: null, failure, status, error: ghErrorText(err) };
    });
  }

  // After a remote git call that failed (`env` is the gitEnv it ran with): git's authentication failure is GitHub's 401
  // and throws NoCredentialError as `api` does; anything else, and a call that carried no pick, returns.
  // It also tells onCall how the named call went: 'ok' for exit 0, 'refused' for the 401, else 'failed'.
  function checkGit(r, env) {
    const picked = env && env.picked;
    if (!picked || !r) return;
    const tell = (outcome) => {
      try { onCall(picked.call, outcome); } catch { /* an observer never changes the call's outcome */ }
    };
    if (r.code === 0) { tell('ok'); return; }
    if (/could not read Username for '[^']*': terminal prompts disabled|Authentication failed for /.test(String(r.stderr || ''))) {
      tell('refused');
      throw credentialRefusal({ status: 401, picked });
    }
    tell('failed');
  }

  function must(what, args, call, opts) {
    return settleRead(what, api(args, call), opts);
  }

  // -> { number, title, body, state: 'OPEN' | 'CLOSED', labels: [names], parent: number | null, order: { number, title, body } | null, subIssues: count,
  //      blockedBy: { nodes: [{ number, state, repository: { nameWithOwner } }], totalCount } }
  // `blockedBy` has the native shape record-dependencies.js reads; totalCount above nodes.length is a partial list.
  function issue(slug, number) {
    checkSlug(slug);
    mustBeMine(slug);
    const what = `issue ${slug}#${number}`;
    const [owner, name] = slug.split('/');
    return observed('read an issue', () => readIssue(number, what, owner, name));
  }

  function readIssue(number, what, owner, name) {
    const args = ['graphql', '-f', `query=${ISSUE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${Number(number)}`];
    const r = exchange(args);
    if (!r.ok) {
      // the credential fault first: gh's 401 line (stdout left out, as issueFailure reads it), gh's integration line, or
      // an error entry that is exactly the integration 403
      if (classifyGhApiError({ ...ghFailure(r), stdout: '' }).status === 401) throw credentialRefusal({ status: 401, picked: r.picked, what: 'read an issue', args });
      if (integrationRefused(r) || forbiddenEntry(r.stdout)) {
        throw credentialRefusal({ status: 403, picked: r.picked, what: 'read an issue', args });
      }
      throw issueFailure(what, r);
    }
    const data = parseRead(what, r.stdout);
    const i = data && data.data && data.data.repository && data.data.repository.issue;
    if (!i) throw new GithubError(what, 'GitHub answered without the issue'); // exit 0, no issue and no error entry: not proof it is missing
    return shapeIssue(i);
  }

  // The repository's default branch, resolved once per repository per engine process.
  function defaultBranch(slug) {
    checkSlug(slug);
    mustBeMine(slug);
    return readDefaultBranch((what, args) => must(what, args, 'read the repository'), defaults, slug);
  }

  // -> { text, sha7 } | null when the file is not on the default branch.
  function fileAtMain(slug, filePath) {
    checkSlug(slug);
    mustBeMine(slug);
    return readFileAtMain((what, args, opts) => must(what, args, 'read a file on a branch', opts), defaultBranch, slug, filePath);
  }

  // -> { size } | null when the file is not on the default branch.
  function fileSizeAtMain(slug, filePath) {
    checkSlug(slug);
    mustBeMine(slug);
    return readSizeAtMain((what, args, opts) => must(what, args, 'read a file on a branch', opts), defaultBranch, slug, filePath);
  }

  // Branch names (without refs/heads/) that start with `prefix`.
  function listBranches(slug, prefix) {
    checkSlug(slug);
    mustBeMine(slug);
    const out = must(`branches of ${slug}`, [`repos/${slug}/git/matching-refs/heads/${encodePath(prefix)}`, '--paginate', '-q', '.[].ref'], 'list branches');
    return String(out).split('\n').map((l) => l.trim()).filter(Boolean).map((r) => r.replace(/^refs\/heads\//, ''));
  }

  // The engine's own login: on the hub path the picked token file's (no GitHub call), on the keychain path `gh api user`'s,
  // read once per client.
  function login() {
    const picked = pick();
    if (picked.login !== null) return picked.login;
    if (cachedLogin !== null) return cachedLogin;
    const what = 'the engine\'s own account';
    const j = parseRead(what, must(what, ['user'], "read the engine's own account"));
    if (!j || typeof j.login !== 'string' || j.login === '') throw new GithubError(what, 'GitHub reported no login');
    cachedLogin = j.login;
    return cachedLogin;
  }

  const isEngine = (actor) => isEngineLogin(login(), actor, source());

  // A predicate for a loop over many actors: the engine's login and the identity source are read once, on its first use (not
  // when it is made, so a loop over no actors reads nothing), where `isEngine` reads them on every comparison.
  function engineMatcher() {
    let bound = null;
    return (actor) => {
      if (bound === null) bound = { mine: login(), src: source() };
      return isEngineLogin(bound.mine, actor, bound.src);
    };
  }

  const client = { host, slug, token, source, api, gitEnv, checkGit, scrub, issue, defaultBranch, fileAtMain, fileSizeAtMain, listBranches, login, isEngine, engineMatcher, for: forSlug };
  return client;
}

// One client per repository, made by `make(slug)` the first time a call names it (a call naming none goes to make(null)),
// each call sent to the client of the repository it names. A router has no working copy, so no gitEnv.
function routeGithub({ host, make }) {
  const clients = new Map();
  const forSlug = (slug = null) => {
    if (!clients.has(slug)) clients.set(slug, make(slug));
    return clients.get(slug);
  };
  return {
    host,
    token: () => forSlug(null).token(),
    api: (args, call) => forSlug(repoOfArgs(args)).api(args, call),
    issue: (slug, number) => forSlug(slug).issue(slug, number),
    defaultBranch: (slug) => forSlug(slug).defaultBranch(slug),
    fileAtMain: (slug, filePath) => forSlug(slug).fileAtMain(slug, filePath),
    fileSizeAtMain: (slug, filePath) => forSlug(slug).fileSizeAtMain(slug, filePath),
    listBranches: (slug, prefix) => forSlug(slug).listBranches(slug, prefix),
    login: (slug = null) => forSlug(slug).login(),
    isEngine: (actor, slug = null) => forSlug(slug).isEngine(actor),
    engineMatcher: (slug = null) => forSlug(slug).engineMatcher(),
    scrub: scrubText,
    for: forSlug,
    gitEnv: () => { throw new GithubError('repository', 'a router has no working copy'); },
  };
}

// Whether the keychain holds the engine's item, never reading its secret (no -w): true, false, or null when the keychain
// could not be asked. `keychain`, when given, is the one keychain file asked (the last argument); else the search list.
function keychainHolds({ exec: runTool = run, env = process.env, keychain } = {}) {
  const args = ['find-generic-password', '-s', KEYCHAIN_SERVICE, ...(keychain === undefined ? [] : [keychain])];
  const r = runTool(SECURITY, args, { env: cleanEnvOf(env) });
  if (r.code === 0 && !r.error) return true;
  if (r.code === 44) return false;
  return null;
}

// POSIX single-quoting: one word whatever it holds.
const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
// The login keychain's file for an account's home: the one a sandboxed try names, so the moved HOME cannot hide it.
const loginKeychain = (home) => nodePath.join(home, 'Library', 'Keychains', 'login.keychain-db');
// The shell line a sandboxed try runs: the item's presence only, no -w, so the secret is never printed.
const keychainTryLine = (home) => `${SECURITY} find-generic-password -s ${KEYCHAIN_SERVICE} ${shellQuote(loginKeychain(home))}`;

// The lines that name the keychain item or speak of it (the storyboard's words). They are built here, the one file that
// names the item, and printed by engine.js and status.js.
const KEYCHAIN_TEXT = Object.freeze({
  noIdentity: Object.freeze([
    'engine: no GitHub identity on this machine (docs/engine-setup.md lists what comes first). Either',
    '  engine identity hub      tokens come from the Dispatch hub, brought by cc-router\'s agent',
    `  or keep a fixed token in the keychain under ${KEYCHAIN_SERVICE} (docs/engine-setup.md, "A machine with no hub")`,
  ]),
  chosenEmpty: `github identity: the keychain. It holds no fixed token (${KEYCHAIN_SERVICE}), so the engine has no GitHub identity on this machine until one is stored there.`,
  chosenHeld: `github identity: the keychain. The engine uses its fixed token (${KEYCHAIN_SERVICE}).`,
  chosenUnknown: `github identity: the keychain. The keychain could not be asked whether it holds a fixed token (${KEYCHAIN_SERVICE}).`,
  holdsRefusal: `engine: the keychain holds a fixed token (${KEYCHAIN_SERVICE}). A machine has one identity: remove that item first. The identity was not changed.`,
  beside: 'setup: the keychain also holds a fixed token. It is not used. Remove it: it would become this machine\'s identity if the engine\'s folder were lost.',
  unused: 'github-tokens/ holds tokens from the hub, and the hub is not chosen on this machine. They are not used. Choose the hub with engine identity hub, or leave them: cc-router\'s agent removes each when it runs out.',
  fixed: (login) => `github: ${login} · fixed token from the keychain`,
});

const failed = (r, { allow404 = false } = {}) => r.failure !== null || (r.status !== null && !(allow404 && r.status === 404));
const why = (r) => oneLine(r.error || r.failure || `HTTP ${r.status}`);

// The adapter that gives claim-store's `ghApi` the client's named `api`. claim-store passes each call's name as the second
// argument; a missing name, or one the table does not hold, is a CallNameError, never an unnamed call.
function claimStoreApi(github) {
  return (args, call) => {
    if (typeof call !== 'string' || !Object.hasOwn(CALL_PERMISSIONS, call)) {
      throw new CallNameError(call === undefined ? args.map(String).join(' ') : call, 'is not a call claim-store makes');
    }
    const r = github.api(args, call);
    // a 410 is the client's answer; claim-store reads it as the network failure it classified it as before
    return r.failure === null && r.status === 410 ? { ...r, failure: 'network-failure', status: null } : r;
  };
}

// Add the in-progress label; called at the claim and again at each resume of the item. -> { ok: true } | { ok: false, detail }
function ensureLabel({ github, slug, number }) {
  checkSlug(slug);
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${number}/labels`, '-f', `labels[]=${IN_PROGRESS_LABEL}`], 'add a label');
  return failed(r) ? { ok: false, detail: `label ${IN_PROGRESS_LABEL}: ${why(r)}` } : { ok: true };
}

function postComment({ github, slug, number, body }) {
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${number}/comments`, '-f', `body=${body}`], 'comment on an issue');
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
// A live claim (`own`, `foreign`) carries `at`, the blob's claimedAt (null when it has none); `foreign` also `runId` (null when
// not a string) and `engine` (its runId is an engine run id, of any issue and any machine).
// A tombstone or a stale claim is `absent` (reclaimable, with `kind` and the blob's `sha` for the conditional write);
// `unreadable` is a failed read (`transport: true`) or a blob that does not parse (a claim nobody may break).
function readClaim({ github, slug, number, host, machine, now }) {
  checkSlug(slug);
  const r = readClaimBlob({ ghApi: claimStoreApi(github) }, slug, number);
  if (r.failure) return { state: 'unreadable', transport: true, detail: `reading the claim failed (${oneLine(r.failure)})` };
  if (r.absent) return { state: 'absent', kind: 'absent', sha: null, content: null, detail: 'no claim' };
  const c = classifyClaimBlob(r.content, msOf(now));
  if (c.state === 'tombstone' || c.state === 'stale') return { state: 'absent', kind: c.state, sha: r.sha, content: r.content, detail: `the earlier claim is ${c.state}` };
  if (c.state === 'unreadable') return { state: 'unreadable', transport: false, detail: 'the claim blob does not parse' };
  const blob = JSON.parse(r.content);
  const at = typeof blob.claimedAt === 'string' ? blob.claimedAt : null; // the claim's time, for a reader that says its age (engine status)
  if (isMine(blob, number, { host, machine })) return { state: 'own', detail: `an engine claim of this machine (${oneLine(blob.runId)})`, runId: blob.runId, at };
  const runId = typeof blob.runId === 'string' ? blob.runId : null;
  return { state: 'foreign', detail: `claimed by run ${oneLine(blob.runId)}`, runId, engine: runId !== null && ENGINE_RUN_ID.test(runId), at };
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
  // The engine compares against engineVersion(), so it stamps the same reading; its 'unknown'
  // fallback never reaches the blob, since claimPayload keeps only an X.Y.Z release (#7010).
  const payload = claimPayload({ issueNumber: number, runId, ttlHours: ENGINE_CLAIM_TTL_HOURS, host, machine, owner, repo, now: t, release: engineVersion() });
  const deps = { ghApi: claimStoreApi(github) };
  const write = () => writeClaimBlob(deps, slug, number, {
    content: payload.fileContent,
    sha: seen.kind === 'absent' ? undefined : seen.sha,
    createOnly: seen.kind === 'absent',
    expectedContent: seen.content,
    message: engineClaimCommitMessage(number, runId),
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

// Writes the tombstone (conditional on the blob's current sha) and removes the label. Never throws, except NoCredentialError
// (the setup's fault, for the caller's credential wait): the failures are returned, and a failed tombstone names the one-year
// TTL, which is all that is left to expire the claim.
// -> { ok: true, labelFailed?: detail } | { ok: false, detail }
// `host` and `machine` are this machine's name and id, as for claimIssue: a live claim is released only when it is this
// machine's engine claim.
function releaseClaim({ github, slug, number, runId, reason, now, host, machine }) {
  const stuck = (d) => ({ ok: false, detail: `${d}; the claim stays until released by hand or its ${ENGINE_CLAIM_TTL_HOURS}-hour TTL ends` });
  try {
    checkSlug(slug);
    const [owner, repo] = slug.split('/');
    const r = readClaimBlob({ ghApi: claimStoreApi(github) }, slug, number);
    if (r.failure) return stuck(`reading the claim failed (${oneLine(r.failure)})`);
    const problems = [];
    if (!r.absent) {
      let blob = null;
      try { blob = JSON.parse(r.content); } catch { /* stays null */ }
      if (blob === null || typeof blob !== 'object' || Array.isArray(blob)) return stuck('the claim blob does not parse');
      if (blob.released !== true) {
        if (!isMine(blob, number, { host, machine })) return stuck(`the claim is not the engine's (run ${oneLine(blob.runId)})`);
        const p = releasePayload({ issueNumber: number, runId, reason, owner, repo, now: msOf(now) });
        const w = writeClaimBlob({ ghApi: claimStoreApi(github) }, slug, number, { content: p.tombstoneContent, sha: r.sha, expectedContent: r.content, message: `Release #${number} for ${runId}` });
        if (!w.ok) return stuck(w.conflict ? 'the claim changed under the release' : `writing the tombstone failed (${oneLine(w.failure || 'unknown')})`);
        const c = postComment({ github, slug, number, body: p.commentBody });
        if (!c.ok) problems.push(c.detail);
      }
    }
    const d = github.api(['--method', 'DELETE', `repos/${slug}/issues/${number}/labels/${encodeURIComponent(IN_PROGRESS_LABEL)}`], 'remove a label');
    if (failed(d, { allow404: true })) problems.push(`label ${IN_PROGRESS_LABEL}: ${why(d)}`);
    return problems.length ? { ok: true, labelFailed: problems.join('; ') } : { ok: true };
  } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
    return stuck(oneLine(err && err.message));
  }
}

module.exports = {
  CALL_PERMISSIONS, CallNameError, isEngineLogin, claimStoreApi, ENGINE_RUN_ID, ENGINE_CLAIM_TTL_HOURS, KEYCHAIN_SERVICE, KEYCHAIN_TEXT, IN_PROGRESS_LABEL,
  NoCredentialError, GithubError, cleanEnvOf, checkSlug, encodePath, errorEntries, hasNotFoundAt, issueFailure, settleRead, parseRead, readDefaultBranch, readFileAtMain, readSizeAtMain, ISSUE_QUERY, shapeIssue, createGithub, routeGithub, repoOfArgs, keychainHolds, shellQuote, loginKeychain, keychainTryLine, mintRunId, readClaim, claimIssue, releaseClaim, ensureLabel,
};
