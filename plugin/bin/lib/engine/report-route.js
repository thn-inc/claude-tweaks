'use strict';
// The report's route window and file-history reader (#7029). The window is the stretch after the setting line
// `engine-takes-wider: on` is merged to main in every repository the engine serves: it starts at the later merge and
// ends 28 days on, or at the 20th medium land counted from the first merge, whichever is first. Each reader asks GitHub
// through `github.api(args, call)`; a failed read throws GithubError, and readWindow turns that into { state: 'unread' }.
const { GithubError, NoCredentialError, checkSlug } = require('./claim');
const pulls = require('./pulls');
const { parseFlatLines } = require('../policy-schema');

const POLICY_PATH = '.claude-tweaks/policy.yml';
const WINDOW_MS = 28 * 24 * 60 * 60 * 1000;
const MEDIUM_LANDS = 20;

// True when the policy text holds the flat line `engine-takes-wider: on`.
function settingHolds(text) {
  return typeof text === 'string' && parseFlatLines(text)['engine-takes-wider'] === 'on';
}

const HISTORY_QUERY = 'query($owner:String!,$name:String!,$path:String!,$endCursor:String){ repository(owner:$owner,name:$name){ defaultBranchRef{ name target{ ... on Commit{ history(path:$path, first:100, after:$endCursor){ pageInfo{ hasNextPage endCursor } nodes{ oid committedDate file(path:$path){ object{ ... on Blob{ text } } } } } } } } } }';

// -> [{ sha, at, text }]: main's commits that touched `path`, oldest first, one paged GraphQL query for the lot (`at`: the commit date;
// `text`: the file as that commit left it, null where the commit deleted it or it is no text). Throws the client's error.
function fileHistory({ github, slug, path }) {
  checkSlug(slug);
  const what = `the history of ${path} at ${slug}`;
  const [owner, name] = slug.split('/');
  const rows = [];
  let cursor = null;
  for (;;) {
    const out = pulls.must(github, what, ['graphql', '-f', `query=${HISTORY_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `path=${path}`, ...(cursor === null ? [] : ['-f', `endCursor=${cursor}`])], 'read the history of a file on main');
    const page = pulls.json(what, out);
    const errors = page && Array.isArray(page.errors) ? page.errors : [];
    if (errors.length) throw new GithubError(what, errors.map((e) => (e && e.message) || 'an error').join('; ').replace(/\s+/g, ' '));
    const ref = page && page.data && page.data.repository && page.data.repository.defaultBranchRef;
    const history = ref && ref.target && ref.target.history;
    if (!history || !Array.isArray(history.nodes)) throw new GithubError(what, 'GitHub answered without the history');
    for (const n of history.nodes) {
      if (!n || typeof n.oid !== 'string' || typeof n.committedDate !== 'string') throw new GithubError(what, 'GitHub answered with a commit that has no sha or date');
      const blob = n.file && n.file.object;
      rows.push({ sha: n.oid, at: n.committedDate, text: blob && typeof blob.text === 'string' ? blob.text : null });
    }
    const info = history.pageInfo;
    if (!info || info.hasNextPage !== true) break;
    if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) throw new GithubError(what, 'GitHub said there is more history without a cursor to read it');
    cursor = info.endCursor;
  }
  return rows.reverse();
}

// -> { at, sha } | null: the oldest commit of `path` on main whose text `holds`, null when none does (a commit that deleted the file does not
// hold). Throws the client's error.
function firstCommitHolding({ github, slug, path, holds }) {
  for (const c of fileHistory({ github, slug, path })) if (c.text !== null && holds(c.text)) return { at: c.at, sha: c.sha };
  return null;
}

// merges: [{ repo, at|null }] one per repository; mediumLands: [{ repo, at }] -> the window (see the header).
function windowOf({ merges, mediumLands, now }) {
  const on = merges.filter((m) => m.at !== null && m.at !== undefined);
  if (on.length === 0) return { state: 'off' };
  if (on.length === 1 && merges.length >= 2) return { state: 'one', repo: on[0].repo, at: on[0].at };
  const times = on.map((m) => new Date(m.at).getTime());
  const start = Math.max(...times);
  const earliest = Math.min(...times);
  const repos = on.map((m) => m.repo);
  const lands = mediumLands.filter((l) => repos.includes(l.repo)).map((l) => new Date(l.at).getTime()).filter((t) => t >= earliest).sort((a, b) => a - b);
  let end = start + WINDOW_MS;
  if (lands.length >= MEDIUM_LANDS) end = Math.min(end, lands[MEDIUM_LANDS - 1]);
  const iso = (t) => new Date(t).toISOString();
  return { state: 'on', start: iso(start), earliest: iso(earliest), end: iso(end), open: new Date(now).getTime() <= end, repos };
}

// Reads each repository's setting merge, then windowOf. Any repository's read failing is { state: 'unread', reason }.
function readWindow({ githubFor, repos, mediumLands, now }) {
  const merges = [];
  for (const repo of repos) {
    try {
      const got = firstCommitHolding({ github: githubFor(repo), slug: repo, path: POLICY_PATH, holds: settingHolds });
      merges.push({ repo, at: got === null ? null : got.at });
    } catch (err) {
      if (err instanceof GithubError || err instanceof NoCredentialError) return { state: 'unread', reason: err.status ? `HTTP ${err.status}` : err.message };
      throw err;
    }
  }
  return windowOf({ merges, mediumLands, now });
}

module.exports = { settingHolds, fileHistory, firstCommitHolding, windowOf, readWindow, POLICY_PATH };
