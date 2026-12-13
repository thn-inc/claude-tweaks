'use strict';
// The parts of an order (#7026): what the door and the candidate lists ask of GitHub about an item's blockers and an order's parts.
//  - mergedState({ github, ref }) -> 'merged' | 'not-merged' | 'unreadable': the one meaning of "a blocking part is merged". An
//    issue is merged when a pull request that closes it was merged into the repository's default branch (the issue may still be
//    open: GitHub closes it later), or when it was closed by hand as completed, whatever references it. A close as not
//    planned is not merged, and when the issue is not closed as completed a merged pull request into another branch is not merged. Any failure to read it is 'unreadable', never 'merged'.
//  - blockingRefs(issue, slug) -> every reference that blocks an item: body lines, cross-repository lines, symbolic lines, native
//    links. waitsOn({ github, slug, issue }) -> the ones that still hold it ([] means nothing does).
//  - listParts({ github, slug, number }) -> the sub-issues of an order.
//  - A reference in another repository is read through github.for(thatRepository) only, so one repository's token never reads
//    another's. Every call is a read with its own name in claim.js's CALL_PERMISSIONS; this file makes no write.
//  - This file requires nothing that spawns: the GitHub-touching modules load lazily, through lib().
let loaded = null;
function lib() {
  if (loaded === null) {
    const refs = require('../issues/cross-repo-refs');
    loaded = {
      GithubError: require('./claim').GithubError,
      parseDependencies: require('../issues/record-dependencies').parseDependencies,
      parseCrossRepoDependencies: refs.parseCrossRepoDependencies,
      parseCrossRepoRef: refs.parseCrossRepoRef,
      GRAPHQL_INT_MAX: refs.GRAPHQL_INT_MAX,
      symbolicBlockerRefs: require('../issues/blocker-lines').symbolicBlockerRefs,
      oneLine: require('./files').oneLine,
    };
  }
  return loaded;
}

const NATIVE_UNREADABLE = 'native blockers (state unreadable)';
const UNREADABLE = ' (state unreadable)';
const OWNER_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_PAGES = 50; // a cursor that never ends is an unreadable answer, not a loop

const MERGED_QUERY = 'query($owner:String!,$name:String!,$number:Int!,$cursor:String){ repository(owner:$owner,name:$name){ defaultBranchRef{ name } issue(number:$number){ state stateReason closedByPullRequestsReferences(first:100, after:$cursor, includeClosedPrs:true){ pageInfo{ hasNextPage endCursor } nodes{ number merged baseRefName } } } } }';
const PARTS_QUERY = 'query($owner:String!,$name:String!,$number:Int!,$cursor:String){ repository(owner:$owner,name:$name){ issue(number:$number){ subIssues(first:100, after:$cursor){ pageInfo{ hasNextPage endCursor } nodes{ number state repository{ nameWithOwner } } } } } }';

const isGithubFault = (err) => err && (err.name === 'GithubError' || err.name === 'NoCredentialError');

// The arguments of one page: -F for the Int, -f for strings (the flags door.js's foreignState uses); no cursor on the first page.
const argsOf = (query, owner, name, number, cursor) => [
  'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${number}`,
  ...(cursor === null ? [] : ['-f', `cursor=${cursor}`]),
];

function mergedState({ github, ref }) {
  const { GRAPHQL_INT_MAX } = lib();
  if (!ref || typeof ref.repo !== 'string' || !OWNER_NAME.test(ref.repo) || /(^|\/)\.\.?(\/|$)/.test(ref.repo) || !Number.isInteger(ref.number) || ref.number < 1 || ref.number > GRAPHQL_INT_MAX) return 'unreadable';
  const [owner, name] = ref.repo.split('/');
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    let r;
    try {
      const client = typeof github.for === 'function' ? github.for(ref.repo) : github;
      r = client.api(argsOf(MERGED_QUERY, owner, name, ref.number, cursor), 'read whether a blocking part is merged');
    } catch (err) {
      if (isGithubFault(err)) return 'unreadable';
      throw err;
    }
    if (!r || r.failure || r.status) return 'unreadable';
    let repository;
    try { repository = JSON.parse(r.stdout).data.repository; } catch { return 'unreadable'; }
    const issue = repository && repository.issue;
    const base = repository && repository.defaultBranchRef && repository.defaultBranchRef.name;
    if (!issue || typeof base !== 'string' || base === '') return 'unreadable';
    const closing = issue.closedByPullRequestsReferences;
    if (!closing || !Array.isArray(closing.nodes)) return 'unreadable';
    if (closing.nodes.some((n) => n && n.merged === true && n.baseRefName === base)) return 'merged';
    const info = closing.pageInfo;
    if (info && info.hasNextPage === true) {
      if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) return 'unreadable';
      cursor = info.endCursor;
      continue;
    }
    // closed as completed is merged whatever pull requests reference it: a reference may be an abandoned pull request
    return issue.state === 'CLOSED' && issue.stateReason === 'COMPLETED' ? 'merged' : 'not-merged';
  }
  return 'unreadable';
}

// The references that block an item, in reading order, each { repo, number, text } or { text, unreadable: true }.
function blockingRefs(issue, slug) {
  const { parseDependencies, parseCrossRepoDependencies, parseCrossRepoRef, GRAPHQL_INT_MAX, symbolicBlockerRefs } = lib();
  const body = typeof issue.body === 'string' ? issue.body : '';
  const out = [];
  for (const n of parseDependencies(body)) {
    out.push(n > GRAPHQL_INT_MAX ? { text: `#${n}${UNREADABLE}`, unreadable: true } : { repo: slug, number: n, text: `#${n}` });
  }
  for (const ref of parseCrossRepoDependencies(body)) {
    const parsed = parseCrossRepoRef(ref);
    if (!parsed || parsed.number > GRAPHQL_INT_MAX) { out.push({ text: `${ref}${UNREADABLE}`, unreadable: true }); continue; }
    const own = parsed.repository.toLowerCase() === slug.toLowerCase(); // a line naming the item's own repository is the `#N` ref
    out.push(own ? { repo: slug, number: parsed.number, text: `#${parsed.number}` } : { repo: parsed.repository, number: parsed.number, text: `${parsed.repository}#${parsed.number}` });
  }
  for (const ref of symbolicBlockerRefs(body)) out.push({ text: ref, unreadable: true });
  const native = issue.blockedBy && typeof issue.blockedBy === 'object' ? issue.blockedBy : {};
  const nodes = Array.isArray(native.nodes) ? native.nodes : [];
  if (native.totalCount > nodes.length) out.push({ text: NATIVE_UNREADABLE, unreadable: true });
  for (const n of nodes) {
    if (!n || typeof n !== 'object' || !Number.isInteger(n.number)) { out.push({ text: NATIVE_UNREADABLE, unreadable: true }); continue; }
    const repo = n.repository && typeof n.repository.nameWithOwner === 'string' ? n.repository.nameWithOwner : null;
    if (repo === null) { out.push({ text: `#${n.number}${UNREADABLE}`, unreadable: true }); continue; }
    const same = repo.toLowerCase() === slug.toLowerCase();
    out.push({ repo: same ? slug : repo, number: n.number, text: `${same ? '' : repo}#${n.number}` });
  }
  const seen = new Set();
  return out.filter((e) => { const key = e.text.toLowerCase(); return seen.has(key) ? false : (seen.add(key), true); });
}

// The blocking references that still hold the item: unreadable ones and those not merged, in blockingRefs order.
function waitsOn({ github, slug, issue }) {
  const holding = [];
  for (const ref of blockingRefs(issue, slug)) {
    const repo = ref.repo === undefined ? null : ref.repo;
    const number = ref.number === undefined ? null : ref.number;
    if (ref.unreadable) { holding.push({ repo, number, text: ref.text, unreadable: true }); continue; }
    const state = mergedState({ github, ref: { repo, number } });
    if (state === 'merged') continue;
    if (state === 'unreadable') holding.push({ repo, number, text: `${ref.text}${UNREADABLE}`, unreadable: true });
    else holding.push({ repo, number, text: ref.text, unreadable: false });
  }
  return holding;
}

// The sub-issues of an order, every page. -> { parts } | { none: true } | { missing: true }; a failed read throws GithubError.
// A GraphQL reply whose errors carry NOT_FOUND at exactly repository,issue (claim.js's issueFailure reads the same).
function notFoundAtIssue(stdout) {
  let body;
  try { body = JSON.parse(stdout); } catch { return false; }
  const errs = body && Array.isArray(body.errors) ? body.errors : [];
  return errs.some((e) => e && e.type === 'NOT_FOUND' && Array.isArray(e.path) && e.path.length === 2 && e.path[0] === 'repository' && e.path[1] === 'issue');
}

function listParts({ github, slug, number }) {
  const { GithubError, oneLine } = lib();
  const what = `the parts of ${slug}#${number}`;
  const [owner, name] = slug.split('/');
  const parts = [];
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = github.api(argsOf(PARTS_QUERY, owner, name, number, cursor), 'list the parts of an order');
    if (notFoundAtIssue(r.stdout)) return { missing: true }; // real gh exits 1 on NOT_FOUND and prints the reply; an endpoint-level 404 is a failed read
    if (r.failure || r.status) throw new GithubError(what, oneLine(r.error || r.failure || `HTTP ${r.status}`), { status: r.status, failure: r.failure });
    let repository;
    try { repository = JSON.parse(r.stdout).data.repository; } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
    const issue = repository && repository.issue;
    if (issue === null) return { missing: true };
    const subs = issue && issue.subIssues;
    if (!subs || !Array.isArray(subs.nodes)) throw new GithubError(what, 'GitHub answered without the parts');
    for (const n of subs.nodes) {
      if (!n || !Number.isInteger(n.number) || !n.repository || typeof n.repository.nameWithOwner !== 'string') throw new GithubError(what, 'GitHub answered with a part it cannot place');
      parts.push({ repo: n.repository.nameWithOwner, number: n.number, state: n.state });
    }
    const info = subs.pageInfo;
    if (info && info.hasNextPage === true) {
      if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) throw new GithubError(what, 'GitHub paged without a cursor');
      cursor = info.endCursor;
      continue;
    }
    return parts.length === 0 ? { none: true } : { parts };
  }
  throw new GithubError(what, 'GitHub paged past the limit');
}

module.exports = { mergedState, blockingRefs, waitsOn, listParts };
