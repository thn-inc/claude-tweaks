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
// run carries only `check_suite.id`, so the name needs another read; no classify.js rule reads it on a
// rollup entry, so the entry leaves the key out rather than invent a value.
//
// Each reader takes the caller's getter (conditional-get.js's `{ get(apiPath, run) }`) and its gh runner
// `run`; it spawns nothing itself. A failed call or an unparseable answer throws.
'use strict';

const SHA = /^[0-9a-f]{40}$/;
const GO_ZERO_TIME = '0001-01-01T00:00:00Z';

function requireSha(sha) {
  if (typeof sha !== 'string' || !SHA.test(sha)) throw new Error(`not a 40-hex commit sha: ${String(sha).slice(0, 80)}`);
}

function readObject(getter, run, apiPath) {
  const body = JSON.parse(String(getter.get(apiPath, run)));
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(`gh api ${apiPath}: not a JSON object`);
  return body;
}

const upper = (v) => String(v || '').toUpperCase();

function readPullRest({ getter, run, pr }) {
  if (!Number.isInteger(pr) || pr <= 0) throw new Error(`PR number must be a positive integer, got: ${String(pr).slice(0, 80)}`);
  const p = readObject(getter, run, `repos/{owner}/{repo}/pulls/${pr}`);
  return {
    state: p.merged === true ? 'MERGED' : upper(p.state),
    mergeStateStatus: upper(p.mergeable_state || 'unknown'),
    mergeable: p.mergeable === true ? 'MERGEABLE' : p.mergeable === false ? 'CONFLICTING' : 'UNKNOWN',
    headRefOid: (p.head && p.head.sha) ?? null,
    baseRefName: (p.base && p.base.ref) ?? null,
    createdAt: p.created_at ?? null,
    isDraft: p.draft === true,
  };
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

// The check runs and commit statuses for `sha` as statusCheckRollup entries, or null when either page
// holds fewer entries than its total_count: a partial rollup could miss a failing check, so the caller
// treats null as a failed read.
function readRollupRest({ getter, run, sha }) {
  requireSha(sha);
  const checks = readObject(getter, run, `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100`);
  const status = readObject(getter, run, `repos/{owner}/{repo}/commits/${sha}/status?per_page=100`);
  if (!Array.isArray(checks.check_runs)) throw new Error('check-runs: check_runs is not an array');
  if (!Array.isArray(status.statuses)) throw new Error('status: statuses is not an array');
  if (checks.total_count > checks.check_runs.length || status.total_count > status.statuses.length) return null;
  return [...checks.check_runs.map(checkRunEntry), ...status.statuses.map(statusContextEntry)];
}

// The workflow runs for `sha` as `gh run list --commit {sha} --limit 100 --json HEAD_RUN_FIELDS` rows
// (classify.js's HEAD_RUN_FIELDS): one page of 100, as gh's --limit 100 lists.
function readHeadRunsRest({ getter, run, sha }) {
  requireSha(sha);
  const page = readObject(getter, run, `repos/{owner}/{repo}/actions/runs?head_sha=${sha}&per_page=100`);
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

module.exports = { readPullRest, readRollupRest, readHeadRunsRest };
