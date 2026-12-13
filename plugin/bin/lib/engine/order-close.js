'use strict';
// The close of an order's parent (#7027): when every part of an order is merged, the engine says so on the parent and closes it.
//  - markerOf(repo, parent) -> the marker line that ends the closing comment; a later look finds it among the engine's own comments.
//  - orderToClose({ github, slug, parent }) -> { close: true, parts: [{ repo, number, pr, prRepo }] } | { close: false } |
//    { close: false, unreadable: true }. Parts are read in listParts order and the reading stops at the first part that is not
//    merged; "merged" is order.js's one meaning (mergedClosing). A part whose state, or whose parts list, cannot be read is
//    unreadable (a GithubError only: a NoCredentialError passes through). No parts and a missing parent are { close: false }.
//    pr/prRepo are the merged closing pull request's number and its own repository; both null for a part closed by hand as completed.
//  - commentText({ repo, parent, parts }) -> the closing comment: the fixed sentence frame, a newline, the marker line.
//  - Every call is made through order.js and named in claim.js's CALL_PERMISSIONS; this file makes no call of its own and no
//    write (the comment and the close are issues.js's postComment and closeIssue). It requires nothing that spawns at load:
//    order.js loads its GitHub modules lazily, and this file loads order.js through lib() so status.js can require it.
let loaded = null;
function lib() {
  if (loaded === null) loaded = { order: require('./order'), GithubError: require('./claim').GithubError };
  return loaded;
}

const markerOf = (repo, parent) => `<!-- engine-order-closed ${repo}#${parent} -->`;

function orderToClose({ github, slug, parent }) {
  const { order, GithubError } = lib();
  let listed;
  try { listed = order.listParts({ github, slug, number: parent }); } catch (err) {
    if (err instanceof GithubError) return { close: false, unreadable: true };
    throw err;
  }
  if (listed.none || listed.missing) return { close: false };
  const parts = [];
  for (const part of listed.parts) {
    const m = order.mergedClosing({ github, ref: { repo: part.repo, number: part.number } });
    if (m.state === 'unreadable') return { close: false, unreadable: true };
    if (m.state !== 'merged') return { close: false };
    parts.push({ repo: part.repo, number: part.number, pr: m.pr, prRepo: m.prRepo });
  }
  return { close: true, parts };
}

// A reference in the parent's own repository is #n, one in another repository owner/name#n (compared case-insensitively).
const named = (repo, home, n) => (repo.toLowerCase() === home.toLowerCase() ? '#' + n : `${repo}#${n}`);

function commentText({ repo, parent, parts }) {
  const list = parts.map((p) => `${named(p.repo, repo, p.number)} (${p.pr === null ? 'closed as completed' : 'pull request ' + named(p.prRepo, repo, p.pr)})`);
  return `Every part of this order is merged: ${list.join(', ')}. The engine closes this issue. Reopen it if the order is not finished.\n${markerOf(repo, parent)}`;
}

module.exports = { markerOf, orderToClose, commentText };
