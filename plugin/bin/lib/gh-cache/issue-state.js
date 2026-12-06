// plugin/bin/lib/gh-cache/issue-state.js — an issue read over REST through the conditional getter (#6727),
// in the shape `gh issue view --json number,title,body,state,stateReason,labels,url,createdAt,closedAt,updatedAt`
// returns it. `gh issue view` is a GraphQL call; the REST answer names the same values differently
// (tests/fixtures/gh-cache/issue-*-rest.json against issue-*-gh.json, captured together):
//   - `state` lowercase, `state_reason` lowercase or null: gh prints OPEN/CLOSED and COMPLETED/NOT_PLANNED, and ''
//     for an open issue.
//   - a label is { id: node_id, name, description, color }: gh's `id` is the GraphQL node id, and REST's own
//     numeric `id` is not it.
//   - `html_url` is gh's `url`; `created_at`/`closed_at`/`updated_at` are the camelCase times, `closed_at` null
//     staying null.
// Like pr-state.js's readers it takes the caller's getter ({ get(apiPath, run, opts) }) and its gh runner `run`,
// spawns nothing itself, and throws on a failed call or an unparseable answer.
'use strict';

const { repoBase } = require('./pr-state');

const upper = (v) => String(v || '').toUpperCase();

function mapLabel(l) {
  const r = l && typeof l === 'object' ? l : {};
  return { id: r.node_id, name: r.name, description: r.description || '', color: r.color };
}

// The ten `gh issue view --json` fields from a REST issue object.
function mapIssue(rest) {
  return {
    number: rest.number,
    title: rest.title,
    body: rest.body ?? '',
    state: upper(rest.state),
    stateReason: rest.state_reason ? upper(rest.state_reason) : '',
    labels: (Array.isArray(rest.labels) ? rest.labels : []).map(mapLabel),
    url: rest.html_url,
    createdAt: rest.created_at ?? null,
    closedAt: rest.closed_at ?? null,
    updatedAt: rest.updated_at ?? null,
  };
}

function readIssueRest({ getter, run, issue, repo, fresh = false }) {
  if (!Number.isInteger(issue) || issue <= 0) throw new Error(`issue number must be a positive integer, got: ${String(issue).slice(0, 80)}`);
  const apiPath = `${repoBase(repo)}/issues/${issue}`;
  const rest = JSON.parse(String(getter.get(apiPath, run, { fresh })));
  if (!rest || typeof rest !== 'object' || Array.isArray(rest)) throw new Error(`gh api ${apiPath}: not a JSON object`);
  if (typeof rest.state !== 'string') throw new Error(`issues/${issue}: no state`);
  return mapIssue(rest);
}

module.exports = { readIssueRest, mapIssue };
