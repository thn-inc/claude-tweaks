'use strict';
// The parts of an order (#7026): what the door and the candidate lists ask of GitHub about an item's blockers and an order's parts.
//  - mergedState({ github, ref }) -> 'merged' | 'not-merged' | 'unreadable': the one meaning of "a blocking part is merged". An
//    issue is merged when a pull request that closes it was merged into the repository's default branch (the issue may still be
//    open: GitHub closes it later), or when it was closed by hand as completed, whatever references it. A close as not
//    planned is not merged, and when the issue is not closed as completed a merged pull request into another branch is not merged. Any failure to read it is 'unreadable', never 'merged'.
//  - mergedClosing({ github, ref }) -> { state, pr, prRepo }: the same read; `pr` is the merged closing pull request's number and `prRepo` its own
//    repository (nameWithOwner; it may differ from the part's), both null for a hand close as completed and for any state but merged.
//  - blockingEntries(issue, slug) -> every blocking line and link as parsed, before any state is read: the one parser behind
//    blockingRefs and door.js's blockers. blockingRefs(issue, slug) -> every reference that blocks an item: body lines,
//    cross-repository lines, symbolic lines (`symbolic: true`: a part not filed yet), native links. waitsOn({ github, slug, issue, memo })
//    -> the ones that still hold it ([] means nothing does). `memo` (a Map, optional) keeps each blocker's merged state for one pass.
//  - isPart(issue): a part of an order (a parent, no sub-issues of its own); the door decides one only behind the setting line.
//  - listParts({ github, slug, number }) -> the sub-issues of an order.
//  - A number GitHub answers NOT_FOUND at repository.issue for is read from the real client's failure: gh exits 1 and claim.js's
//    api() returns stdout null with gh's stdout, the GraphQL answer, at the end of `error` (ghErrorText joins message, stderr, stdout).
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

const MERGED_QUERY = 'query($owner:String!,$name:String!,$number:Int!,$cursor:String){ repository(owner:$owner,name:$name){ defaultBranchRef{ name } issue(number:$number){ state stateReason closedByPullRequestsReferences(first:100, after:$cursor, includeClosedPrs:true){ pageInfo{ hasNextPage endCursor } nodes{ number merged baseRefName repository{ nameWithOwner } } } } } }';
const PARTS_QUERY = 'query($owner:String!,$name:String!,$number:Int!,$cursor:String){ repository(owner:$owner,name:$name){ issue(number:$number){ subIssues(first:100, after:$cursor){ pageInfo{ hasNextPage endCursor } nodes{ number state repository{ nameWithOwner } } } } } }';

const isGithubFault = (err) => err && (err.name === 'GithubError' || err.name === 'NoCredentialError');
const isPart = (issue) => issue.parent !== null && issue.subIssues === 0;

// The GraphQL error entries of a failed read: the JSON answer that ends the real client's `error` text, else none. The answer
// is the one '{' from which the rest of the text parses whole; neither query here returns an issue's own text.
function errorEntries(r) {
  const text = r && typeof r.error === 'string' ? r.error : '';
  for (let i = text.indexOf('{'); i !== -1; i = text.indexOf('{', i + 1)) {
    if (i > 0 && !/\s/.test(text[i - 1])) continue; // ghErrorText joins its parts with a space
    let body;
    try { body = JSON.parse(text.slice(i)); } catch { continue; }
    return body && Array.isArray(body.errors) ? body.errors.filter((e) => e && typeof e === 'object') : [];
  }
  return [];
}

// A failed read whose errors carry NOT_FOUND at exactly repository,issue (claim.js's issueFailure reads the same): no such issue.
const notFoundAtIssue = (r) => errorEntries(r).some((e) => e.type === 'NOT_FOUND' && Array.isArray(e.path) && e.path.length === 2 && e.path[0] === 'repository' && e.path[1] === 'issue');

// The arguments of one page: -F for the Int, -f for strings (the flags door.js's foreignState uses); no cursor on the first page.
const argsOf = (query, owner, name, number, cursor) => [
  'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${number}`,
  ...(cursor === null ? [] : ['-f', `cursor=${cursor}`]),
];

// `memo`: one read per blocker per pass (keyed repo#number, the repository lowercased); a new pass hands a new Map.
function mergedState({ github, ref, memo }) {
  if (!(memo instanceof Map) || !ref || typeof ref.repo !== 'string') return readMerged(github, ref).state;
  const key = `${ref.repo.toLowerCase()}#${ref.number}`;
  if (!memo.has(key)) memo.set(key, readMerged(github, ref).state);
  return memo.get(key);
}

// The same read, naming the merged closing pull request: { state, pr, prRepo } (pr and prRepo null for a hand close and for any state but merged).
const mergedClosing = ({ github, ref }) => readMerged(github, ref);

const verdict = (state, pr = null, prRepo = null) => ({ state, pr, prRepo });

function readMerged(github, ref) {
  const { GRAPHQL_INT_MAX } = lib();
  if (!ref || typeof ref.repo !== 'string' || !OWNER_NAME.test(ref.repo) || /(^|\/)\.\.?(\/|$)/.test(ref.repo) || !Number.isInteger(ref.number) || ref.number < 1 || ref.number > GRAPHQL_INT_MAX) return verdict('unreadable');
  const [owner, name] = ref.repo.split('/');
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    let r;
    let client;
    try {
      client = typeof github.for === 'function' ? github.for(ref.repo) : github;
      r = client.api(argsOf(MERGED_QUERY, owner, name, ref.number, cursor), 'read whether a blocking part is merged');
    } catch (err) {
      if (isGithubFault(err)) return verdict('unreadable');
      throw err;
    }
    if (r && (r.failure || r.status) && page === 0 && notFoundAtIssue(r)) return pullMergedState(client, ref); // a number that is no issue may be a pull request
    if (!r || r.failure || r.status) return verdict('unreadable');
    let repository;
    try { repository = JSON.parse(r.stdout).data.repository; } catch { return verdict('unreadable'); }
    const issue = repository && repository.issue;
    const base = repository && repository.defaultBranchRef && repository.defaultBranchRef.name;
    if (!issue || typeof base !== 'string' || base === '') return verdict('unreadable');
    const closing = issue.closedByPullRequestsReferences;
    if (!closing || !Array.isArray(closing.nodes)) return verdict('unreadable');
    const hit = closing.nodes.find((n) => n && n.merged === true && n.baseRefName === base);
    if (hit) { // a merged node whose number or repository cannot be read is an unreadable answer: never a hand close
      const prRepo = hit.repository && typeof hit.repository.nameWithOwner === 'string' ? hit.repository.nameWithOwner : null;
      return Number.isInteger(hit.number) && prRepo !== null ? verdict('merged', hit.number, prRepo) : verdict('unreadable');
    }
    const info = closing.pageInfo;
    if (info && info.hasNextPage === true) {
      if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) return verdict('unreadable');
      cursor = info.endCursor;
      continue;
    }
    // closed as completed is merged whatever pull requests reference it: a reference may be an abandoned pull request
    return issue.state === 'CLOSED' && issue.stateReason === 'COMPLETED' ? verdict('merged') : verdict('not-merged');
  }
  return verdict('unreadable');
}

// A number that is no issue, read as a pull request (door.js's localState falls back the same way): merged into the default
// branch is merged; open, closed without merging, or merged into another branch is not; any failed read is unreadable.
function pullMergedState(client, ref) {
  let r;
  try { r = client.api([`repos/${ref.repo}/pulls/${ref.number}`], 'read a pull request'); } catch (err) {
    if (isGithubFault(err)) return verdict('unreadable');
    throw err;
  }
  if (!r || r.failure || r.status) return verdict('unreadable');
  let pr;
  try { pr = JSON.parse(r.stdout); } catch { return verdict('unreadable'); }
  const base = pr && pr.base;
  const main = base && base.repo && base.repo.default_branch;
  if (!pr || typeof pr.merged !== 'boolean' || !base || typeof base.ref !== 'string' || typeof main !== 'string' || main === '') return verdict('unreadable');
  return pr.merged && base.ref === main ? verdict('merged', ref.number, ref.repo) : verdict('not-merged');
}

// Every blocking line and link of an item as parsed, in reading order, before any state is read: { kind: 'body', number } |
// { kind: 'cross', ref } (the line's own owner/name#N text) | { kind: 'symbolic', text } | { kind: 'native', repo, number, state, text }
// | { kind: 'native', text, unreadable: true }. Not de-duplicated: each reader maps then de-duplicates its own texts.
function blockingEntries(issue, slug) {
  const { parseDependencies, parseCrossRepoDependencies, symbolicBlockerRefs } = lib();
  const body = typeof issue.body === 'string' ? issue.body : '';
  const out = [];
  for (const n of parseDependencies(body)) out.push({ kind: 'body', number: n });
  for (const ref of parseCrossRepoDependencies(body)) out.push({ kind: 'cross', ref });
  for (const text of symbolicBlockerRefs(body)) out.push({ kind: 'symbolic', text });
  const native = issue.blockedBy && typeof issue.blockedBy === 'object' ? issue.blockedBy : {};
  const nodes = Array.isArray(native.nodes) ? native.nodes : [];
  if (native.totalCount > nodes.length) out.push({ kind: 'native', text: NATIVE_UNREADABLE, unreadable: true });
  for (const n of nodes) {
    if (!n || typeof n !== 'object' || !Number.isInteger(n.number)) { out.push({ kind: 'native', text: NATIVE_UNREADABLE, unreadable: true }); continue; }
    const repo = n.repository && typeof n.repository.nameWithOwner === 'string' ? n.repository.nameWithOwner : null;
    if (repo === null) { out.push({ kind: 'native', text: `#${n.number}${UNREADABLE}`, unreadable: true }); continue; }
    const same = repo.toLowerCase() === slug.toLowerCase();
    out.push({ kind: 'native', repo: same ? slug : repo, number: n.number, state: n.state, text: `${same ? '' : repo}#${n.number}` });
  }
  return out;
}

// The references that block an item, in reading order, each { repo, number, text } or { text, unreadable: true } (with
// `symbolic: true` for a part not filed yet: it holds the item, though no state of it failed to read).
function blockingRefs(issue, slug) {
  const { parseCrossRepoRef, GRAPHQL_INT_MAX } = lib();
  const refOf = (e) => {
    if (e.kind === 'body') return e.number > GRAPHQL_INT_MAX ? { text: `#${e.number}${UNREADABLE}`, unreadable: true } : { repo: slug, number: e.number, text: `#${e.number}` };
    if (e.kind === 'cross') {
      const parsed = parseCrossRepoRef(e.ref);
      if (!parsed || parsed.number > GRAPHQL_INT_MAX) return { text: `${e.ref}${UNREADABLE}`, unreadable: true };
      const own = parsed.repository.toLowerCase() === slug.toLowerCase(); // a line naming the item's own repository is the `#N` ref
      return own ? { repo: slug, number: parsed.number, text: `#${parsed.number}` } : { repo: parsed.repository, number: parsed.number, text: `${parsed.repository}#${parsed.number}` };
    }
    if (e.kind === 'symbolic') return { text: e.text, unreadable: true, symbolic: true };
    return e.unreadable ? { text: e.text, unreadable: true } : { repo: e.repo, number: e.number, text: e.text };
  };
  const seen = new Set();
  return blockingEntries(issue, slug).map(refOf).filter((e) => {
    const key = e.text.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The blocking references that still hold the item: unreadable ones and those not merged, in blockingRefs order.
function waitsOn({ github, slug, issue, memo }) {
  const holding = [];
  for (const ref of blockingRefs(issue, slug)) {
    const repo = ref.repo === undefined ? null : ref.repo;
    const number = ref.number === undefined ? null : ref.number;
    if (ref.unreadable) { holding.push({ repo, number, text: ref.text, unreadable: true, ...(ref.symbolic ? { symbolic: true } : {}) }); continue; }
    const state = mergedState({ github, ref: { repo, number }, memo });
    if (state === 'merged') continue;
    const unreadable = state === 'unreadable';
    holding.push({ repo, number, text: unreadable ? `${ref.text}${UNREADABLE}` : ref.text, unreadable });
  }
  return holding;
}

// The sub-issues of an order, every page. -> { parts } | { none: true } | { missing: true }; a failed read throws GithubError.
function listParts({ github, slug, number }) {
  const { GithubError, oneLine } = lib();
  const what = `the parts of ${slug}#${number}`;
  const [owner, name] = slug.split('/');
  const parts = [];
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = github.api(argsOf(PARTS_QUERY, owner, name, number, cursor), 'list the parts of an order');
    if ((r.failure || r.status) && notFoundAtIssue(r)) return { missing: true }; // an endpoint-level 404 carries no NOT_FOUND entry: a failed read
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

module.exports = { mergedState, mergedClosing, blockingEntries, blockingRefs, waitsOn, listParts, isPart, NATIVE_UNREADABLE, UNREADABLE };
