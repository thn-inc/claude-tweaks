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

// The open issues of a repository, one paginated GraphQL call, never naming `body`; `labels` (a constant list) narrows the
// query to issues that carry every one. -> { total, issues: [{ number, title, labels: string[], parent: number | null, subIssues: number }] }
// Owner and name are bound as `-f` variables (an all-numeric name must stay a string).
const OPEN_ISSUES_QUERY = (labels) => `query($owner:String!,$name:String!,$endCursor:String){ repository(owner:$owner,name:$name){ issues(states:OPEN, first:100, after:$endCursor${labels.length ? `, labels:${JSON.stringify(labels)}` : ''}){ totalCount pageInfo{ hasNextPage endCursor } nodes{ number title labels(first:100){ nodes{ name } } parent{ number } subIssues{ totalCount } } } } }`;

function listOpenIssues(github, slug, { labels = [] } = {}) {
  const what = `open issues of ${slug}`;
  const [owner, name] = slug.split('/');
  const r = github.api(['graphql', '--paginate', '--slurp', '-f', `query=${OPEN_ISSUES_QUERY(labels)}`, '-f', `owner=${owner}`, '-f', `name=${name}`]);
  if (failed(r)) throw new GithubError(what, why(r), { status: r.status, failure: r.failure });
  let pages;
  try { pages = JSON.parse(r.stdout); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
  if (!Array.isArray(pages) || pages.length === 0) throw new GithubError(what, 'GitHub answered with something that is not a list of pages');
  const issues = [];
  let total = 0;
  for (const page of pages) {
    const errors = page && Array.isArray(page.errors) ? page.errors : [];
    if (errors.length) throw new GithubError(what, oneLine(errors.map((e) => (e && e.message) || 'an error').join('; ')));
    const list = page && page.data && page.data.repository && page.data.repository.issues;
    if (!list || !Array.isArray(list.nodes)) throw new GithubError(what, 'GitHub answered without the issue list');
    if (Number.isInteger(list.totalCount) && total === 0) total = list.totalCount;
    for (const n of list.nodes) {
      issues.push({
        number: n.number,
        title: String(n.title || ''),
        labels: normalizeLabelNames(((n.labels && n.labels.nodes) || []).map((l) => l.name)),
        parent: n.parent && Number.isInteger(n.parent.number) ? n.parent.number : null,
        subIssues: n.subIssues && Number.isInteger(n.subIssues.totalCount) ? n.subIssues.totalCount : 0,
      });
    }
  }
  return { total, issues };
}

module.exports = { issueLabels, postComment, closePull, listOpenIssues };
