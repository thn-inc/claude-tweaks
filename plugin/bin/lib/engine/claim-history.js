'use strict';
// Session claims from the claims branch's history (#7028): who else holds an issue, and since when, as the claims-registry
// branch's commits tell it. Two reads, both through `github.api(args, call)`:
//  - 'read the claims branch': one list of the branch's commits since `since` (sha, message, date), paginated.
//  - 'read the claim': one read of the claim file as it stood at each claim commit in the window.
// Cost: one list, plus one read per claim commit in the window. A release or any other commit is not read.
// A GitHub failure on either read throws GithubError (pulls.must); the caller says what it could not read. The one exception is a
// 404 on the list: a repository whose claims-registry branch was never made has had no claim, so it answers [].
const { ENGINE_RUN_ID, GithubError, checkSlug } = require('./claim');
const { CLAIMS_BRANCH, claimFilePath, claimRelease } = require('../issues/claims');
const pulls = require('./pulls');

// The commit message a claim write carries: "Claim issue #N" or "Claim #N for <runId>"; "Release claim on issue #N" and the like do not match.
// Defined here until #7028 moves it to issues/claims.js as CLAIM_COMMIT_MESSAGE.
const CLAIM_MESSAGE = /^Claim (?:issue )?#(\d+)\b/;

// A claim blob's JSON -> an object, or null when it does not parse or is not an object.
function parseBlob(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

// -> [{ issue, runId, claimedAt, release, commit }], newest commit first: every claim in the window that is neither a
// tombstone, an engine's, nor unreadable. `since` is an ISO string.
function sessionClaims(github, slug, { since }) {
  checkSlug(slug);
  const what = `the claims branch of ${slug}`;
  let list;
  try {
    list = pulls.must(github, what, [`repos/${slug}/commits?sha=${CLAIMS_BRANCH}&since=${encodeURIComponent(since)}&per_page=100`, '--paginate', '-q', '.[] | {sha: .sha, message: .commit.message, date: .commit.committer.date}'], 'read the claims branch');
  } catch (e) {
    if (e instanceof GithubError && e.status === 404) return [];
    throw e;
  }
  const out = [];
  for (const c of String(list).split('\n').filter((l) => l.trim() !== '').map((l) => pulls.json(what, l))) {
    if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.sha !== 'string') throw new GithubError(what, 'GitHub answered with a commit that is not an object with a sha');
    const m = typeof c.message === 'string' ? CLAIM_MESSAGE.exec(c.message) : null;
    if (!m) continue;
    const issue = Number(m[1]);
    const read = pulls.json(what, pulls.must(github, what, [`repos/${slug}/contents/${claimFilePath(issue)}?ref=${c.sha}`, '-q', '{content: (.content | @base64d), sha: .sha}'], 'read the claim'));
    const blob = read && typeof read.content === 'string' ? parseBlob(read.content) : null;
    if (!blob || blob.released === true) continue;
    if (typeof blob.runId === 'string' && ENGINE_RUN_ID.test(blob.runId)) continue;
    out.push({
      issue,
      runId: typeof blob.runId === 'string' ? blob.runId : null,
      claimedAt: typeof blob.claimedAt === 'string' ? blob.claimedAt : null,
      release: claimRelease(read.content),
      commit: c.sha,
    });
  }
  return out;
}

module.exports = { sessionClaims, CLAIM_MESSAGE };
