'use strict';
// The session's GitHub client for the door (#7013): the `github` object `engine/door.js`'s reader reads through, over the
// session's own `gh` (the queue pull's `deps.run('gh', ...)`). It answers like `engine/claim.js`'s `createGithub` for the four
// calls the door makes, minus the engine's tokens, credential routing and call-permission table: the session reads with its
// own login, so `call` is accepted and ignored. The REST reads (settleRead, parseRead, readDefaultBranch, readFileAtMain) and
// the slug check are claim.js's own. Requires `claim.js` and `claim-store.js` on first use, not at load:
// `claim-store.js` loads node:child_process, and requiring this file loads neither it nor `engine/admit.js`.

const GRAPHQL_FAILED = 'GitHub could not answer the read';

let loaded = null;
function lib() {
  if (loaded === null) {
    const claim = require('../engine/claim');
    const store = require('../issues/claim-store');
    loaded = {
      GithubError: claim.GithubError, checkSlug: claim.checkSlug, issueFailure: claim.issueFailure, ISSUE_QUERY: claim.ISSUE_QUERY, shapeIssue: claim.shapeIssue,
      settleRead: claim.settleRead, parseRead: claim.parseRead, readDefaultBranch: claim.readDefaultBranch, readFileAtMain: claim.readFileAtMain, readSizeAtMain: claim.readSizeAtMain,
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

  // Why a graphql call failed: claim.js's issueFailure, the one reading of gh's error entries and stderr (stdout is never
  // searched as text and never put in a message).
  function issueFailure(what, err) {
    const { GithubError, issueFailure: failure } = lib();
    // error is the spawn error's code, as claim.js's exec seam gives it: a missing gh reads as 'ENOENT' (gh-absent); the child's
    // message is never passed, since execFile's `Command failed: gh api graphql -f query=...` line carries the whole query
    const e = failure(what, { stdout: (err && err.stdout) ?? '', stderr: String((err && err.stderr) ?? ''), error: err && err.code === 'ENOENT' ? 'ENOENT' : '' });
    // GithubError's message is `${what}: ${detail}`: an empty detail (no error entry, empty stderr) gets the fixed one
    return e.message.length > `${what}: `.length ? e : new GithubError(what, GRAPHQL_FAILED, { status: e.status, failure: e.failure });
  }

  const must = (what, args, opts) => lib().settleRead(what, api(args), opts);

  function issue(slug, number) {
    const { GithubError, ISSUE_QUERY, shapeIssue, checkSlug, parseRead } = lib();
    checkSlug(slug);
    const what = `issue ${slug}#${number}`;
    const [owner, name] = slug.split('/');
    let stdout;
    try {
      stdout = gh(['api', 'graphql', '-f', `query=${ISSUE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${Number(number)}`]);
    } catch (err) {
      throw issueFailure(what, err);
    }
    const data = parseRead(what, stdout);
    const i = data && data.data && data.data.repository && data.data.repository.issue;
    if (!i) throw new GithubError(what, 'GitHub answered without the issue');
    return shapeIssue(i);
  }

  function defaultBranch(slug) {
    const { checkSlug, readDefaultBranch } = lib();
    checkSlug(slug);
    return readDefaultBranch(must, defaults, slug);
  }

  // -> { text, sha7 } | null when the file is not on the default branch
  function fileAtMain(slug, filePath) {
    const { checkSlug, readFileAtMain } = lib();
    checkSlug(slug);
    return readFileAtMain(must, defaultBranch, slug, filePath);
  }

  // -> { size } | null when the file is not on the default branch
  function fileSizeAtMain(slug, filePath) {
    const { checkSlug, readSizeAtMain } = lib();
    checkSlug(slug);
    return readSizeAtMain(must, defaultBranch, slug, filePath);
  }

  // The session cannot know the engine's login, and the door's label counts (auto:build, set-aside) are an admin's, never the engine's.
  return { issue, api, fileAtMain, fileSizeAtMain, isEngine: () => false, engineMatcher: () => () => false };
}

// One read per slug and path per client; a failed read throws and is not kept (the shape engine/status.js's doorRows uses).
function withFileCache(client) {
  const files = new Map();
  const sizes = new Map();
  const cached = (map, read) => (slug, p) => { const key = `${slug}\0${p}`; if (!map.has(key)) map.set(key, read(slug, p)); return map.get(key); };
  const out = { ...client, fileAtMain: cached(files, (slug, p) => client.fileAtMain(slug, p)) };
  if (client.fileSizeAtMain) out.fileSizeAtMain = cached(sizes, (slug, p) => client.fileSizeAtMain(slug, p));
  return out;
}

module.exports = { createDoorGithub, withFileCache };
