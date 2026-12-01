'use strict';
// The engine's reads and writes of an issue and a pull request beyond the claim (#6388). Every call goes through
// `github.api` (claim.js's createGithub), which never throws and returns { stdout, failure, status, error? }: a failed
// read is thrown here as claim.GithubError, a failed write is returned as { ok: false, detail }.
const { GithubError } = require('./claim');
const { oneLine } = require('./files');
const { normalizeLabelNames } = require('../issues/record-vocabulary');

const failed = (r) => r.failure !== null || r.status !== null;
const why = (r) => oneLine(r.error || r.failure || `HTTP ${r.status}`);

// The issue's label names, every page: `--slurp` makes one array of pages, flattened and reduced to names here, once.
function issueLabels(github, slug, number) {
  const what = `labels of ${slug}#${number}`;
  const r = github.api(['--method', 'GET', `repos/${slug}/issues/${number}/labels`, '--paginate', '--slurp']);
  if (failed(r)) throw new GithubError(what, why(r), { status: r.status, failure: r.failure });
  let pages;
  try { pages = JSON.parse(r.stdout); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new GithubError(what, 'GitHub answered with something that is not a list of pages');
  return normalizeLabelNames(pages.flat());
}

// -> { ok: true } | { ok: false, detail }
function postComment(github, slug, number, body) {
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${number}/comments`, '-f', `body=${body}`]);
  return failed(r) ? { ok: false, detail: `the comment on #${number}: ${why(r)}` } : { ok: true };
}

// -> { ok: true } | { ok: false, detail }
function closePull(github, slug, pr) {
  const r = github.api(['--method', 'PATCH', `repos/${slug}/pulls/${pr}`, '-f', 'state=closed']);
  return failed(r) ? { ok: false, detail: `closing pull request #${pr}: ${why(r)}` } : { ok: true };
}

module.exports = { issueLabels, postComment, closePull };
