'use strict';
// The close of an order's parent (#7027): when every part of an order is merged, the engine says so on the parent and closes it.
//  - markerOf(repo, parent) -> the marker line that ends the closing comment; a later look finds it among the engine's own comments.
//  - orderToClose({ github, slug, parent }) -> { close: true, parts: [{ repo, number, pr, prRepo }] } | { close: false } |
//    { close: false, unreadable: true } | { close: false, unreadable: true, partsList: message }. Parts are read in listParts
//    order and the reading stops at the first part that is not merged; "merged" is order.js's one meaning (mergedClosing). A
//    part whose state, or whose parts list, cannot be read is unreadable; partsList (the error's message) marks the list read.
//    Only the parts-list read (listParts) passes a NoCredentialError through: order.js reads a part's merged state with
//    isGithubFault, so a refused token there is unreadable too. No parts and a missing parent are { close: false }.
//    pr/prRepo are the merged closing pull request's number and its own repository; both null for a part closed by hand as completed.
//  - commentText({ repo, parent, parts }) -> the closing comment: the fixed sentence frame, a newline, the marker line.
//  - Its calls are order.js's listParts and mergedClosing, pulls.js's engineMatcher, comments and issueEvents, the client's
//    issue read, door.js's readSetting, issues.js's listOpenIssues, and its two writes, issues.js's postComment and closeIssue;
//    each is named in claim.js's CALL_PERMISSIONS, and it builds no gh call of its own. It requires nothing that spawns at load:
//    every module is loaded through lib(), so status.js can require it.
const path = require('node:path');

let loaded = null;
function lib() {
  if (loaded === null) {
    loaded = {
      order: require('./order'), GithubError: require('./claim').GithubError, issues: require('./issues'), pulls: require('./pulls'),
      files: require('./files'), shapes: require('./shapes'), door: require('./door'),
    };
  }
  return loaded;
}

const CLOSED_ORDERS_FILE = 'closed-orders.json';
const KEEP_PER_REPO = 20;

const markerOf = (repo, parent) => `<!-- engine-order-closed ${repo}#${parent} -->`;

function orderToClose({ github, slug, parent }) {
  const { order, GithubError } = lib();
  let listed;
  try { listed = order.listParts({ github, slug, number: parent }); } catch (err) {
    if (err instanceof GithubError) return { close: false, unreadable: true, partsList: err.message };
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

// One look at a parent -> { outcome, detail? }, outcome 'closed' | 'not-merged' | 'unreadable' | 'reopened' | 'already-closed' |
// 'post-failed' | 'close-failed'. The parts are read first (orderToClose: the reading stops at the first part not merged), so a
// close-only retry also needs every part still merged. The engine's marker counts only in a comment whose author the engine
// matcher accepts; with it, a `reopened` event later than that comment stops the look (a reopen by anyone only stops the
// engine closing again), and without a reopen the look closes only, posting no second comment. The parent's state is read
// last, just before the first write: a parent closed meanwhile (v6's reconciler) gets nothing. A GithubError from a read is
// 'unreadable' (the next look reads again); a NoCredentialError passes through, except on a part's merged state, which reads
// unreadable. The two writes are issues.js's postComment and closeIssue; a failed one is retried at the next look. A close that closed-orders.json cannot record stays 'closed'.
function closeOrder({ github, slug, parent, dir, now, say = () => {} }) {
  const { issues, pulls, files, GithubError } = lib();
  const o = orderToClose({ github, slug, parent });
  if (o.unreadable) {
    const what = o.partsList === undefined ? "a part's state could not be read" : `its parts list could not be read: ${o.partsList}`;
    say(`${slug}: order #${parent} was not looked at (${what}); the next look reads it again`);
    return o.partsList === undefined ? { outcome: 'unreadable' } : { outcome: 'unreadable', detail: o.partsList };
  }
  if (!o.close) return { outcome: 'not-merged' };
  const marker = markerOf(slug, parent);
  try {
    const isMine = pulls.engineMatcher(github, slug);
    const mine = pulls.comments(github, slug, parent)
      .filter((c) => c.login && isMine(c.login) && String(c.body).split(/\r?\n/).some((l) => l.trim() === marker)).pop();
    if (mine) {
      // a marker comment with no time, or a reopen with none, reads as a reopen after the marker (the side that does not close)
      const at = mine.createdAt === null ? NaN : Date.parse(mine.createdAt);
      if (pulls.issueEvents(github, slug, parent).some((e) => e.event === 'reopened' && !(Date.parse(e.createdAt) <= at))) return { outcome: 'reopened' };
    }
    const state = github.issue(slug, parent);
    if (!state || state.state !== 'OPEN') return { outcome: 'already-closed' };
    if (!mine) {
      const p = issues.postComment(github, slug, parent, commentText({ repo: slug, parent, parts: o.parts }));
      if (!p.ok) {
        say(`${slug}: order #${parent}: the closing comment could not be posted (${p.detail}); tried again at the next look`);
        return { outcome: 'post-failed', detail: p.detail };
      }
    }
  } catch (err) {
    if (!(err instanceof GithubError)) throw err;
    say(`${slug}: order #${parent} could not be read (${err.message}); read again at the next look`);
    return { outcome: 'unreadable', detail: err.message };
  }
  const c = issues.closeIssue(github, slug, parent);
  if (!c.ok) {
    say(`${slug}: order #${parent}: commented, but the issue could not be closed (${c.detail}); closed at the next look`);
    return { outcome: 'close-failed', detail: c.detail };
  }
  say(`${slug}: order #${parent} is closed: every part is merged`);
  try {
    recordClosed(dir, { repo: slug, number: parent, parts: o.parts.length, closedAt: files.isoOf(now) });
  } catch (err) {
    say(`${slug}: order #${parent} is closed, but engine status cannot list it (${err.message})`);
  }
  return { outcome: 'closed' };
}

// The orders the engine closed, from closed-orders.json ({ v: 1, orders: [{ repo, number, parts, closedAt }] }), in file
// order. A missing file, a directory or a link in its place, text that is not JSON, another version, or any row that is not a
// slug, a positive number and part count and an ISO time reads as none: one malformed row makes the whole file read as none.
const posInt = (v) => Number.isInteger(v) && v > 0;
function readClosedOrders(dir) {
  const { files, shapes } = lib();
  let v;
  try {
    const text = files.readText(path.join(dir, CLOSED_ORDERS_FILE));
    if (text === null) return [];
    v = JSON.parse(text);
  } catch { return []; }
  if (!v || typeof v !== 'object' || v.v !== 1 || !Array.isArray(v.orders)) return [];
  const ok = (r) => r && typeof r === 'object' && shapes.isSlug(r.repo) && posInt(r.number) && posInt(r.parts) && shapes.isIsoTime(r.closedAt);
  if (!v.orders.every(ok)) return [];
  return v.orders.map(({ repo, number, parts, closedAt }) => ({ repo, number, parts, closedAt }));
}

// Appends one closed order and keeps the newest KEEP_PER_REPO of its repository (the oldest, first in file order, dropped);
// written through a temporary file and a rename. An fs error throws. A file readClosedOrders reads as none (one malformed row
// included) is replaced by a file holding only the new row: its other rows are dropped.
function recordClosed(dir, { repo, number, parts, closedAt }) {
  const { files } = lib();
  const orders = [...readClosedOrders(dir), { repo, number, parts, closedAt }];
  let drop = orders.filter((r) => r.repo === repo).length - KEEP_PER_REPO;
  const kept = orders.filter((r) => !(r.repo === repo && drop-- > 0));
  files.writeJsonAtomic(path.join(dir, CLOSED_ORDERS_FILE), { v: 1, orders: kept });
}

// The hourly look at one repository (#7027): reads the setting first (an unread setting or no `engine-takes-wider: on` is no look,
// with no further call), lists every open issue once (unfiltered, uncapped), and closeOrder's each one with sub-issues.
// A GithubError from the list propagates to the caller; a NoCredentialError passes through. -> { looked }.
const ORDER_LOOK_MS = 60 * 60 * 1000;
function lookRepo({ github, slug, dir, now, say = () => {} }) {
  const { door, issues } = lib();
  const read = door.readSetting(github, slug);
  if (read.settingUnread || !read.setting.wider) return { looked: 0 };
  const parents = issues.listOpenIssues(github, slug).issues.filter((i) => i.subIssues > 0);
  for (const i of parents) closeOrder({ github, slug, parent: i.number, dir, now, say });
  return { looked: parents.length };
}

// The look right after a part lands (#7027): the same setting gate as lookRepo, then closeOrder on the one parent. Only a
// GithubError (by name, as the setting read may come from a module that is not loaded here) is said and read as 'unreadable';
// anything else, a NoCredentialError included, is thrown so a token refused right after a land reaches the caller's refusal path.
// -> { outcome }, 'off' when the setting is unread or wider is not on (no further call).
function lookAfterLand({ github, slug, parent, dir, now, say = () => {} }) {
  const { door } = lib();
  try {
    const read = door.readSetting(github, slug);
    if (read.settingUnread || !read.setting.wider) return { outcome: 'off' };
    return closeOrder({ github, slug, parent, dir, now, say });
  } catch (err) {
    if (!err || err.name !== 'GithubError') throw err;
    say(`${slug}: order #${parent} was not looked at after the land (${err.message}); the hourly look reads it`);
    return { outcome: 'unreadable' };
  }
}

module.exports = { ORDER_LOOK_MS, lookRepo, lookAfterLand, CLOSED_ORDERS_FILE, KEEP_PER_REPO, markerOf, orderToClose, commentText, closeOrder, readClosedOrders, recordClosed };
