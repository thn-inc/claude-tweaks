// plugin/bin/lib/gh-cache/pr-state.js — a PR's state, check rollup and head workflow runs read over
// REST through the conditional cache (#6658), in the shapes `gh pr view --json` and `gh run list --json`
// return them. A REST read the cache answers `304` costs no primary rate limit; the GraphQL read it
// replaces (`gh pr view --json statusCheckRollup`) is charged on every poll.
//
// The value mapping comes from a live probe of both answers for the same heads
// (tests/fixtures/gh-cache/pr-state-*.json; gh 2.106.0, 2026-12-05):
//   - pulls/{n}: `state` lowercase, `merged` a boolean (gh's MERGED), `mergeable` true/false/null,
//     `mergeable_state` the lowercase mergeStateStatus vocabulary.
//   - check-runs: `status`/`conclusion` lowercase; a pending `conclusion` is null where gh prints "",
//     and a null `completed_at` is gh's zero time "0001-01-01T00:00:00Z".
//   - actions/runs: `status`/`conclusion` stay lowercase (gh run list prints them so); a pending
//     `conclusion` is null where gh prints ""; `name` is the workflow's name, which gh run list prints
//     as both `name` and `workflowName`.
// Not reproduced: a CheckRun's `workflowName` (GraphQL's checkSuite.workflowRun.workflow.name). A check
// run carries only `check_suite.id`, so the name needs another read; the entry leaves the key out rather
// than invent a value. With no workflowName on a REST rollup entry, classify.js's supersededTemplateRows
// treats the workflow as unnamed, so its same-workflow restriction does not apply on pr-checks.js's REST path.
//
// Each reader takes the caller's getter (conditional-get.js's `{ get(apiPath, run) }`) and its gh runner
// `run`; it spawns nothing itself. A failed call or an unparseable answer throws.
//
// Every read passes `opts.read`, a tag naming what it reads: `{ kind, pr }` for the pull, `{ kind, sha }`
// for the others, with `kind` one of READ_KINDS. A caller that records its reads (lib/pr-checks/source.js's
// recordingGetter) tells them apart by the tag, so no reader of the records re-spells these paths. Every
// page of a paged list carries its first page's tag. conditional-get.js reads only `fresh` and ignores it.
//
// A caller whose cwd is not the PR's repository passes `repo` ('owner/name' or 'HOST/owner/name', what
// `--repo` takes): the paths then name that repository literally and never carry the host. The host is
// the caller's to give gh (its `run` adds `--hostname`); `splitRepo` is the one parse of the string.
// Without `repo` the paths keep gh's {owner}/{repo} placeholders, which gh expands from the cwd.
'use strict';

const { REFUSED_CODE } = require('./conditional-get');

const SHA = /^[0-9a-f]{40}$/;

const READ_KINDS = Object.freeze({ PULL: 'pull', CHECK_RUNS: 'check-runs', STATUSES: 'statuses', WORKFLOW_RUNS: 'workflow-runs' });
const GO_ZERO_TIME = '0001-01-01T00:00:00Z';

const REPO_PART = /^[A-Za-z0-9_.-]+$/;
const REPO_HOST = /^[A-Za-z0-9.-]+(:[0-9]+)?$/;

// 'owner/name' or 'HOST/owner/name' as { host, owner, name } (host null when absent); throws on anything
// else, so a hostile or malformed string never reaches an API path or a gh argv.
function splitRepo(repo) {
  const parts = typeof repo === 'string' ? repo.split('/') : [];
  const host = parts.length === 3 ? parts[0] : null;
  const [owner, name] = parts.slice(-2);
  // `.` and `..` match REPO_PART but are never GitHub names, and in an API path they would address another endpoint.
  const part = (s) => REPO_PART.test(s || '') && s !== '.' && s !== '..';
  const ok = (parts.length === 2 || parts.length === 3) && part(owner) && part(name)
    && (host === null || REPO_HOST.test(host));
  if (!ok) throw new Error(`not an owner/name or HOST/owner/name repository: ${String(repo).slice(0, 80)}`);
  return { host, owner, name };
}

function repoBase(repo) {
  if (repo === undefined || repo === null) return 'repos/{owner}/{repo}';
  const { owner, name } = splitRepo(repo);
  return `repos/${owner}/${name}`;
}

function requireSha(sha) {
  if (typeof sha !== 'string' || !SHA.test(sha)) throw new Error(`not a 40-hex commit sha: ${String(sha).slice(0, 80)}`);
}

// A REST answer's body as a JSON object; throws on unparseable text or any other JSON value.
function parseObject(body, apiPath) {
  const parsed = JSON.parse(String(body));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`gh api ${apiPath}: not a JSON object`);
  return parsed;
}

function readObject(getter, run, apiPath, opts) {
  return parseObject(opts ? getter.get(apiPath, run, opts) : getter.get(apiPath, run), apiPath);
}

const upper = (v) => String(v || '').toUpperCase();

function mergeableStatus(mergeable) {
  if (mergeable === true) return 'MERGEABLE';
  if (mergeable === false) return 'CONFLICTING';
  return 'UNKNOWN';
}

// The seven `gh pr view --json` fields from a REST pull object; throws when it carries no state.
function mapPull(p, pr) {
  if (typeof p.state !== 'string') throw new Error(`pulls/${pr}: no state`);
  return {
    state: p.merged === true ? 'MERGED' : upper(p.state),
    mergeStateStatus: upper(p.mergeable_state || 'unknown'),
    mergeable: mergeableStatus(p.mergeable),
    headRefOid: (p.head && p.head.sha) ?? null,
    baseRefName: (p.base && p.base.ref) ?? null,
    createdAt: p.created_at ?? null,
    isDraft: p.draft === true,
  };
}

function readPullRest({ getter, run, pr, repo, fresh = false }) {
  if (!Number.isInteger(pr) || pr <= 0) throw new Error(`PR number must be a positive integer, got: ${String(pr).slice(0, 80)}`);
  return mapPull(readObject(getter, run, `${repoBase(repo)}/pulls/${pr}`, { fresh, read: { kind: READ_KINDS.PULL, pr } }), pr);
}

function checkRunEntry(c) {
  const r = c && typeof c === 'object' ? c : {};
  return {
    __typename: 'CheckRun',
    name: r.name,
    status: upper(r.status),
    conclusion: upper(r.conclusion),
    detailsUrl: r.details_url || '',
    startedAt: r.started_at || GO_ZERO_TIME,
    completedAt: r.completed_at || GO_ZERO_TIME,
  };
}

function statusContextEntry(s) {
  const r = s && typeof s === 'object' ? s : {};
  return {
    __typename: 'StatusContext',
    context: r.context,
    state: upper(r.state),
    targetUrl: r.target_url || '',
    startedAt: r.created_at || GO_ZERO_TIME,
  };
}

const PER_PAGE = 100;
const MAX_PAGES = 10;

// Every `key` item of a paged list read, or null when the list cannot be read whole. Page 1 is `path`
// itself (so an unpaged read keeps its cache key); page N adds `&page=N`, each page its own read
// through the getter and so its own cache key. A first page that cannot be read throws, as any read
// does; after it, a page that fails, is malformed or comes back short before total_count is reached
// returns null, and so does a list longer than MAX_PAGES pages (1,000 entries): never a partial list.
// A refused page (REFUSED_CODE, the machine's read gate) is rethrown: a refusal is not a failed read.
function readAllPages(getter, run, path, key, opts) {
  const first = readObject(getter, run, path, opts);
  if (!Array.isArray(first[key])) throw new Error(`${path}: ${key} is not an array`);
  const items = [...first[key]];
  let page = first[key];
  for (let n = 2; ; n++) {
    if (!(first.total_count > items.length)) return items;
    if (page.length < PER_PAGE || n > MAX_PAGES) return null;
    try {
      const body = readObject(getter, run, `${path}&page=${n}`, opts);
      if (!Array.isArray(body[key])) return null;
      page = body[key];
    } catch (err) {
      if (err && err.code === REFUSED_CODE) throw err;
      return null;
    }
    items.push(...page);
  }
}

// The check runs and commit statuses for `sha` as statusCheckRollup entries, every page of each, or
// null when either list cannot be read whole (readAllPages): a partial rollup could miss a failing
// check, so the caller treats null as a failed read.
function readRollupRest({ getter, run, sha, repo }) {
  requireSha(sha);
  const base = repoBase(repo);
  const checkRuns = readAllPages(getter, run, `${base}/commits/${sha}/check-runs?per_page=${PER_PAGE}`, 'check_runs', { read: { kind: READ_KINDS.CHECK_RUNS, sha } });
  if (checkRuns === null) return null;
  const statuses = readAllPages(getter, run, `${base}/commits/${sha}/status?per_page=${PER_PAGE}`, 'statuses', { read: { kind: READ_KINDS.STATUSES, sha } });
  if (statuses === null) return null;
  return [...checkRuns.map(checkRunEntry), ...statuses.map(statusContextEntry)];
}

// The workflow runs for `sha` as `gh run list --commit {sha} --limit 100 --json HEAD_RUN_FIELDS` rows
// (classify.js's HEAD_RUN_FIELDS): one page of 100, as gh's --limit 100 lists.
function readHeadRunsRest({ getter, run, sha, repo }) {
  requireSha(sha);
  const page = readObject(getter, run, `${repoBase(repo)}/actions/runs?head_sha=${sha}&per_page=100`, { read: { kind: READ_KINDS.WORKFLOW_RUNS, sha } });
  if (!Array.isArray(page.workflow_runs)) throw new Error('actions/runs: workflow_runs is not an array');
  return page.workflow_runs.map((w) => {
    const r = w && typeof w === 'object' ? w : {};
    return {
      databaseId: r.id,
      name: r.name,
      workflowName: r.name,
      status: r.status,
      conclusion: r.conclusion || '',
      url: r.html_url,
      startedAt: r.run_started_at,
      event: r.event,
      createdAt: r.created_at,
    };
  });
}

module.exports = { READ_KINDS, splitRepo, repoBase, parseObject, mapPull, readPullRest, readRollupRest, readHeadRunsRest };
