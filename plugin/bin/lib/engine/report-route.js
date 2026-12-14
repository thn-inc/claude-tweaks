'use strict';
// The report's route window and file-history reader (#7029). The window is the stretch after the setting line
// `engine-takes-wider: on` is merged to main in every repository the engine serves: it starts at the later merge and
// ends 28 days on, or at the 20th medium land counted from the first merge, whichever is first. Each reader asks GitHub
// through `github.api(args, call)`; a failed read throws GithubError, and readWindow turns that into { state: 'unread' }.
const { GithubError, NoCredentialError, checkSlug, encodePath, readDefaultBranch } = require('./claim');
const pulls = require('./pulls');
const { parseFlatLines } = require('../policy-schema');

const POLICY_PATH = '.claude-tweaks/policy.yml';
const WINDOW_MS = 28 * 24 * 60 * 60 * 1000;
const MEDIUM_LANDS = 20;

// True when the policy text holds the flat line `engine-takes-wider: on`.
function settingHolds(text) {
  return typeof text === 'string' && parseFlatLines(text)['engine-takes-wider'] === 'on';
}

// -> [{ sha, at }]: main's commits that touched `path`, oldest first (`at`: the committer date). Throws the client's error.
function fileHistory({ github, slug, path }) {
  checkSlug(slug);
  const what = `the history of ${path} at ${slug}`;
  const branch = readDefaultBranch((w, args) => pulls.must(github, w, args, 'read the repository'), new Map(), slug);
  const out = pulls.must(github, what, [`repos/${slug}/commits?sha=${encodeURIComponent(branch)}&path=${encodeURIComponent(path)}&per_page=100`, '--paginate', '-q', '.[] | {sha: .sha, at: .commit.committer.date}'], 'read the history of a file on main');
  const rows = String(out).split('\n').filter((l) => l.trim() !== '').map((l) => pulls.json(what, l));
  for (const r of rows) {
    if (!r || typeof r.sha !== 'string' || typeof r.at !== 'string') throw new GithubError(what, 'GitHub answered with a commit that has no sha or date');
  }
  return rows.reverse();
}

// -> { at, sha } | null: the oldest commit of `path` on main whose text `holds`, null when none does. Throws the client's error.
function firstCommitHolding({ github, slug, path, holds }) {
  const what = `${path} at ${slug}`;
  for (const c of fileHistory({ github, slug, path })) {
    const read = pulls.json(what, pulls.must(github, what, [`repos/${slug}/contents/${encodePath(path)}?ref=${c.sha}`, '-q', '{content: (.content | @base64d)}'], 'read a file at a commit'));
    if (read && typeof read.content === 'string' && holds(read.content)) return { at: c.at, sha: c.sha };
  }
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
      if (err instanceof GithubError || err instanceof NoCredentialError) return { state: 'unread', reason: err.message };
      throw err;
    }
  }
  return windowOf({ merges, mediumLands, now });
}

module.exports = { settingHolds, fileHistory, firstCommitHolding, windowOf, readWindow, POLICY_PATH };
