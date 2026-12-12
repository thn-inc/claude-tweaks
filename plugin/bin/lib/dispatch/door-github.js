'use strict';
// The session's GitHub client for the door (#7013): the `github` object `engine/door.js`'s reader reads through, over the
// session's own `gh` (the queue pull's `deps.run('gh', ...)`). It answers like `engine/claim.js`'s `createGithub` for the four
// calls the door makes, minus the engine's tokens, credential routing and call-permission table: the session reads with its
// own login, so `call` is accepted and ignored. Requires `claim.js` and `claim-store.js` on first use, not at load:
// `claim-store.js` loads node:child_process, and requiring this file loads neither it nor `engine/admit.js`.

const GRAPHQL_FAILED = 'GitHub could not answer the read';

let loaded = null;
function lib() {
  if (loaded === null) {
    const claim = require('../engine/claim');
    const store = require('../issues/claim-store');
    loaded = {
      GithubError: claim.GithubError, encodePath: claim.encodePath, checkSlug: claim.checkSlug, errorEntries: claim.errorEntries, hasNotFoundAt: claim.hasNotFoundAt, ISSUE_QUERY: claim.ISSUE_QUERY, shapeIssue: claim.shapeIssue,
      classifyGhApiError: store.classifyGhApiError, ghErrorText: store.ghErrorText,
    };
  }
  return loaded;
}

// gh -> { issue, api, fileAtMain, isEngine, engineMatcher }. `gh(args) -> string` runs gh and returns stdout, or throws the
// child_process error (with .stdout / .stderr when it has them).
function createDoorGithub({ gh }) {
  const defaults = new Map();

  function api(args) {
    try {
      return { stdout: gh(['api', ...args]), failure: null, status: null };
    } catch (err) {
      const { classifyGhApiError, ghErrorText } = lib();
      return { stdout: (err && err.stdout) ?? null, ...classifyGhApiError(err), error: ghErrorText(err) };
    }
  }

  // Why a graphql call failed. gh prints the whole answer on stdout, the issue's own title and body among it, so stdout is
  // never searched as text and never put in a message: its error entries decide (as claim.js's issueFailure does), and only
  // when it holds none is gh's own text (stderr) read, with stdout left out.
  function issueFailure(what, err) {
    const { GithubError, errorEntries, hasNotFoundAt, classifyGhApiError, ghErrorText } = lib();
    const errs = errorEntries(err && err.stdout);
    if (hasNotFoundAt(errs, 'repository', 'issue')) return new GithubError(what, 'GitHub has no such issue', { status: 404 });
    if (errs.length) {
      const denied = errs.some((e) => e.type === 'FORBIDDEN' || e.type === 'INSUFFICIENT_SCOPES');
      const said = errs.map((e) => e.message).filter((m) => typeof m === 'string').join('; ');
      return new GithubError(what, oneLine(said) || GRAPHQL_FAILED, { failure: denied ? 'permission-denied' : 'network-failure' });
    }
    const bare = { ...err, stdout: '' };
    const { failure, status } = classifyGhApiError(bare);
    // an endpoint-level 404 (a wrong but well-formed host) is no proof the issue is missing: a failed read
    if (status === 404) return new GithubError(what, oneLine(ghErrorText(bare)) || GRAPHQL_FAILED, { failure: 'network-failure' });
    return new GithubError(what, oneLine(ghErrorText(bare)) || GRAPHQL_FAILED, { status, failure });
  }

  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const refused = (what, r) => new (lib().GithubError)(what, oneLine(r.error || r.failure || `HTTP ${r.status}`) || GRAPHQL_FAILED, { status: r.status, failure: r.failure });
  function must(what, args, { allow404 = false } = {}) {
    const r = api(args);
    if (allow404 && r.status === 404) return null;
    if (r.failure || r.status) throw refused(what, r);
    return r.stdout;
  }
  function parse(what, out) {
    try { return JSON.parse(out); } catch { throw new (lib().GithubError)(what, 'GitHub answered with text that is not JSON'); }
  }

  function issue(slug, number) {
    const { GithubError, ISSUE_QUERY, shapeIssue, checkSlug } = lib();
    checkSlug(slug);
    const what = `issue ${slug}#${number}`;
    const [owner, name] = slug.split('/');
    let stdout;
    try {
      stdout = gh(['api', 'graphql', '-f', `query=${ISSUE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${Number(number)}`]);
    } catch (err) {
      throw issueFailure(what, err);
    }
    const data = parse(what, stdout);
    const i = data && data.data && data.data.repository && data.data.repository.issue;
    if (!i) throw new GithubError(what, 'GitHub answered without the issue');
    return shapeIssue(i);
  }

  function defaultBranch(slug) {
    if (defaults.has(slug)) return defaults.get(slug);
    const out = String(must(`default branch of ${slug}`, [`repos/${slug}`, '-q', '.default_branch'])).trim();
    if (!out) throw new (lib().GithubError)(`default branch of ${slug}`, 'GitHub reported none');
    defaults.set(slug, out);
    return out;
  }

  // -> { text, sha7 } | null when the file is not on the default branch
  function fileAtMain(slug, filePath) {
    const { GithubError, encodePath } = lib();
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

  // The session cannot know the engine's login, and the door's label counts (auto:build, set-aside) are an admin's, never the engine's.
  return { issue, api, fileAtMain, isEngine: () => false, engineMatcher: () => () => false };
}

// One read per slug and path per client; a failed read throws and is not kept (the shape engine/status.js's doorRows uses).
function withFileCache(client) {
  const files = new Map();
  return { ...client, fileAtMain: (slug, p) => { const key = `${slug}\0${p}`; if (!files.has(key)) files.set(key, client.fileAtMain(slug, p)); return files.get(key); } };
}

module.exports = { createDoorGithub, withFileCache };
