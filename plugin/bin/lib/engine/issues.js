'use strict';
// The engine's reads and writes of an issue and a pull request beyond the claim (#6388). Every call goes through
// `github.api` (claim.js's createGithub), which returns { stdout, failure, status, error? }: a failed read is thrown
// here as claim.GithubError, a failed write is returned as { ok: false, detail }. `github.api` throws
// NoCredentialError (no usable token, GitHub's 401 or the integration 403), which passes through to the item runner.
const { GithubError } = require('./claim');
const { oneLine } = require('./files');
const { normalizeLabelNames } = require('../issues/record-vocabulary');
const { GRAPHQL_INT_MAX } = require('../issues/cross-repo-refs');

const failed = (r) => r.failure !== null || r.status !== null;
const why = (r) => oneLine(r.error || r.failure || `HTTP ${r.status}`);

// The issue's label names, every page: `--slurp` makes one array of pages, flattened and reduced to names here, once.
function issueLabels(github, slug, number) {
  const what = `labels of ${slug}#${number}`;
  const r = github.api(['--method', 'GET', `repos/${slug}/issues/${number}/labels`, '--paginate', '--slurp'], 'read the labels of an issue');
  if (failed(r)) throw new GithubError(what, why(r), { status: r.status, failure: r.failure });
  let pages;
  try { pages = JSON.parse(r.stdout); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new GithubError(what, 'GitHub answered with something that is not a list of pages');
  return normalizeLabelNames(pages.flat());
}

// -> { ok: true } | { ok: false, detail }
function postComment(github, slug, number, body) {
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${number}/comments`, '-f', `body=${body}`], 'comment on an issue');
  return failed(r) ? { ok: false, detail: `the comment on #${number}: ${why(r)}` } : { ok: true };
}

// A label of the repository (idempotent: GitHub's 422 naming `already_exists` is a label that is there, so ok).
// -> { ok: true } | { ok: false, detail }
function createLabel(github, slug, name) {
  const r = github.api(['--method', 'POST', `repos/${slug}/labels`, '-f', `name=${name}`], 'create a label');
  if (!failed(r)) return { ok: true };
  if (r.status === 422 && /already_exists/.test(String(r.error || ''))) return { ok: true };
  return { ok: false, detail: `creating the label ${name}: ${why(r)}` };
}

// -> { ok: true } | { ok: false, detail }
function editIssueBody(github, slug, number, body) {
  const r = github.api(['--method', 'PATCH', `repos/${slug}/issues/${number}`, '-f', `body=${body}`], 'edit the body of an issue');
  return failed(r) ? { ok: false, detail: `editing the body of #${number}: ${why(r)}` } : { ok: true };
}

// -> { ok: true } | { ok: false, detail }
function closePull(github, slug, pr) {
  const r = github.api(['--method', 'PATCH', `repos/${slug}/pulls/${pr}`, '-f', 'state=closed'], 'close a pull request');
  return failed(r) ? { ok: false, detail: `closing pull request #${pr}: ${why(r)}` } : { ok: true };
}

// The open issues of a repository, newest first, never naming `body`; `labels` (a constant list) narrows the query to issues
// that carry every one. Paged by hand on `pageInfo` (a hundred a page, the cursor sent as a `-f` variable): once `limit` issues
// are in hand no further page is read, so the limit bounds the fetch (the page that reaches it is kept whole). `total` is the
// repository's own count from the first page. -> { total, issues: [{ number, title, labels: string[], parent: number | null, subIssues: number }] }
// Owner and name are bound as `-f` variables (an all-numeric name must stay a string).
const OPEN_ISSUES_QUERY = (labels) => `query($owner:String!,$name:String!,$endCursor:String){ repository(owner:$owner,name:$name){ issues(states:OPEN, first:100, after:$endCursor, orderBy:{field:CREATED_AT,direction:DESC}${labels.length ? `, labels:${JSON.stringify(labels)}` : ''}){ totalCount pageInfo{ hasNextPage endCursor } nodes{ number title labels(first:100){ nodes{ name } } parent{ number } subIssues{ totalCount } } } } }`;

function listOpenIssues(github, slug, { labels = [], limit = Infinity } = {}) {
  const what = `open issues of ${slug}`;
  const [owner, name] = slug.split('/');
  const issues = [];
  let total = 0;
  let cursor = null;
  for (let first = true; ; first = false) {
    const r = github.api(['graphql', '-f', `query=${OPEN_ISSUES_QUERY(labels)}`, '-f', `owner=${owner}`, '-f', `name=${name}`, ...(cursor === null ? [] : ['-f', `endCursor=${cursor}`])], 'list open issues');
    if (failed(r)) throw new GithubError(what, why(r), { status: r.status, failure: r.failure });
    let page;
    try { page = JSON.parse(r.stdout); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
    if (page === null || typeof page !== 'object' || Array.isArray(page)) throw new GithubError(what, 'GitHub answered with something that is not a page');
    const errors = Array.isArray(page.errors) ? page.errors : [];
    if (errors.length) throw new GithubError(what, oneLine(errors.map((e) => (e && e.message) || 'an error').join('; ')));
    const list = page.data && page.data.repository && page.data.repository.issues;
    if (!list || !Array.isArray(list.nodes)) throw new GithubError(what, 'GitHub answered without the issue list');
    if (first && Number.isInteger(list.totalCount)) total = list.totalCount;
    for (const n of list.nodes) {
      issues.push({
        number: n.number,
        title: String(n.title || ''),
        labels: normalizeLabelNames(((n.labels && n.labels.nodes) || []).map((l) => l.name)),
        parent: n.parent && Number.isInteger(n.parent.number) ? n.parent.number : null,
        subIssues: n.subIssues && Number.isInteger(n.subIssues.totalCount) ? n.subIssues.totalCount : 0,
      });
    }
    const info = list.pageInfo;
    if (issues.length >= limit || !info || info.hasNextPage !== true) break;
    // a page that says there is more with no new cursor would be read again for ever
    if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) throw new GithubError(what, 'GitHub said there are more issues without a cursor to read them');
    cursor = info.endCursor;
  }
  return { total, issues };
}

// When `label` was last put on each of `numbers`: GraphQL aliases over the issues' label events, fifty per call, never naming
// `body`. -> Map<number, { at, by } | null>: null when the issue has no such event in its last hundred, GitHub has no such
// issue, or the call or its answer could not be read (a batch that fails gives null for its numbers and the next goes on).
// The numbers are checked to be issue numbers before they go into the query text; `label` is matched here, never sent.
const HISTORY_BATCH = 50;
const HISTORY_FIELDS = 'timelineItems(itemTypes:[LABELED_EVENT], last:100){ nodes{ ... on LabeledEvent{ createdAt actor{ login } label{ name } } } }';

function grantHistory(github, slug, numbers, label) {
  for (const n of numbers) if (!Number.isInteger(n) || n < 1 || n > GRAPHQL_INT_MAX) throw new TypeError(`${oneLine(String(n))} is not an issue number`);
  const [owner, name] = slug.split('/');
  const map = new Map(numbers.map((n) => [n, null]));
  for (let i = 0; i < numbers.length; i += HISTORY_BATCH) {
    const batch = numbers.slice(i, i + HISTORY_BATCH);
    const query = `query($owner:String!,$name:String!){ repository(owner:$owner,name:$name){ ${batch.map((n) => `i${n}: issue(number:${n}){ ${HISTORY_FIELDS} }`).join(' ')} } }`;
    const r = github.api(['graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`], 'read the grant history');
    if (failed(r)) continue;
    let repository;
    try { repository = JSON.parse(r.stdout).data.repository; } catch { continue; }
    if (!repository || typeof repository !== 'object') continue;
    for (const n of batch) {
      const nodes = repository[`i${n}`] && repository[`i${n}`].timelineItems && repository[`i${n}`].timelineItems.nodes;
      if (!Array.isArray(nodes)) continue;
      const last = nodes.filter((e) => e && e.label && e.label.name === label && typeof e.createdAt === 'string').pop();
      if (last) map.set(n, { at: last.createdAt, by: last.actor && typeof last.actor.login === 'string' ? last.actor.login : null });
    }
  }
  return map;
}

module.exports = { issueLabels, createLabel, editIssueBody, postComment, closePull, listOpenIssues, grantHistory };
