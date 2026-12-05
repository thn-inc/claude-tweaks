// plugin/bin/lib/walkthrough/exposure.js — the one place the recording's embed/link
// decision is made (#4612). The packet never embeds a recording or a screenshot, in any
// repository visibility; this decides whether a remote link may be shown at all.
//
// The gh runner is injected, and nothing here spawns: the identity read is the cached one
// (gh-cache/repo-identity.js), which reads its own cache entry under the injected env.
'use strict';

const { EXPOSURE } = require('../wrap-up/packet-contract');
const { checkLink, isCredentialRefusal, isImageUrl } = require('../wrap-up/packet-links');
const { readRepoIdentity } = require('../gh-cache/repo-identity');

// A cached identity may be older than the repository's last visibility change. A stale
// `private` (the repository was made public meanwhile) is the answer that widens exposure:
// decideExposure links a store only when visibility reads `private`. So this read takes the
// one hour the user chose at plan review (#6658) instead of the identity's 24 h TTL, which
// bounds that widening to an hour. A stale `public` only withholds.
const REPO_VISIBILITY_MAX_AGE_MS = 60 * 60 * 1000;

// Only an explicit `isPrivate: true` is private. An unreadable, malformed or unexpected
// answer, and an answer with no `isPrivate` field (null), counts as public, so a failed
// lookup can never widen what a store may hold. `opts` is the identity reader's
// `{ cwd, env, dir, now, homeDir }`.
function readRepoVisibility(gh, opts = {}) {
  try {
    const identity = readRepoIdentity({ ...opts, run: gh, maxAgeMs: REPO_VISIBILITY_MAX_AGE_MS });
    return identity.isPrivate === true ? 'private' : 'public';
  } catch {
    return 'public';
  }
}

// The url's own hostname is the allowed one: a store may live on any host, and checkLink
// is used here for its credential screen. Null when the url does not parse.
function hostnameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

// In order: an unprobed store, or one whose anonymous fetch was not refused, stays
// local. A landing page the credential rule refuses is withheld; one refused any other
// way stays local. An image url is not a landing page. A secret gist is never enough,
// and an Actions artifact only counts in a repository that reads as exactly `private`.
function decideExposure({ repoVisibility, storeProbe } = {}) {
  if (!storeProbe || storeProbe.anonymousFetch !== 'refused') return EXPOSURE.LOCAL_ONLY;
  const { url, store } = storeProbe;
  const hostname = hostnameOf(url);
  if (hostname === null) return EXPOSURE.LOCAL_ONLY;
  const link = checkLink(url, { allowedHosts: [hostname] });
  if (!link.ok) return isCredentialRefusal(link.reason) ? EXPOSURE.WITHHELD : EXPOSURE.LOCAL_ONLY;
  if (isImageUrl(url)) return EXPOSURE.LOCAL_ONLY;
  if (store === 'secret-gist') return EXPOSURE.LOCAL_ONLY;
  if (store === 'actions-artifact' && repoVisibility !== 'private') return EXPOSURE.LOCAL_ONLY;
  return EXPOSURE.LINKED_PRIVATE;
}

module.exports = { REPO_VISIBILITY_MAX_AGE_MS, decideExposure, readRepoVisibility };
