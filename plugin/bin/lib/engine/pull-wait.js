'use strict';
// What waits for the session lane's next pull (#7028): the text of engine status's "waits for the session lane's next pull" block
// and of its one-line summary, and the reads behind them. Pure but for lastSessionClaim, which reads the claims branch.
//  sinceOf({ events, grantedAt, givenBackAt })  when the item last became pullable: the latest of the ready put-on, the grant and the give-back
//  oldestOf(items)                              the item that has waited longest (items are the door's rows plus `since`)
//  reasonText(item)                             the door's word for why the engine leaves it, "given back at Plan" for a readable give-back
//  lastSessionClaim(github, slug, { now })      the newest session claim of the last 7 days, or null; throws what sessionClaims throws
//  blockLines / summaryLine                     the block and the summary line
// Not a ready path: it reads when the ready label was last put on, and writes nothing.
const { REASON_WORDS } = require('./door');
const { readGivenBack } = require('./given-back-marker');
const { ageText } = require('./accept');
const { msOf } = require('./files');
const { sessionClaims } = require('./claim-history');
const { isReleaseVersion } = require('../plugin-version');
const { isOlderRelease } = require('../issues/claims');
const { LABELS } = require('../issues/record-vocabulary');

const HEADING = "waits for the session lane's next pull";
const LEAD = `  ${HEADING}`.padEnd(45);
const WINDOW_MS = 7 * 24 * 3600 * 1000;
const NO_CLAIM_LINE = '  no session has claimed an item here in the last 7 days';
const STARTS_NO_SESSION = "  The engine starts no session: a pull is yours to start, or your routine's.";

// An ISO string's time in ms, or null when it is not a string or does not parse.
function timeOf(v) {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}

function sinceOf({ events, grantedAt, givenBackAt }) {
  const times = [grantedAt, givenBackAt];
  for (const e of Array.isArray(events) ? events : []) {
    if (e && e.event === 'labeled' && e.label === LABELS.READY) times.push(e.createdAt);
  }
  let best = null;
  for (const t of times) {
    const ms = timeOf(t);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best === null ? null : new Date(best).toISOString();
}

// The item with the smallest since; a tie goes to the lower number, and an undated item sorts after every dated one.
function oldestOf(items) {
  let best = null;
  let bestMs = null;
  for (const item of items) {
    const ms = timeOf(item.since);
    const earlier = best === null
      || (ms !== null && (bestMs === null || ms < bestMs))
      || (ms === bestMs && item.number < best.number);
    if (earlier) { best = item; bestMs = ms; }
  }
  return best;
}

function reasonText(item) {
  if (item.reason === 'given-back') {
    const read = readGivenBack(item.givenBack);
    return read ? `given back at ${read.station}` : 'given back';
  }
  return REASON_WORDS[item.reason];
}

// Every claim in the window is read and the newest by claimedAt is taken, rather than stopping at the newest commit: commit order
// and claimedAt order can disagree (clock skew, a retried commit), an unparseable claimedAt is deliberately unranked, and the
// read cost (one per claim in the window) is documented in docs/engine-setup.md.
function lastSessionClaim(github, slug, { now }) {
  const nowMs = msOf(now);
  const claims = sessionClaims(github, slug, { since: new Date(nowMs - WINDOW_MS).toISOString() });
  let best = null;
  let bestMs = null;
  for (const c of claims) {
    const ms = timeOf(c.claimedAt);
    if (ms !== null && (bestMs === null || ms > bestMs)) { best = c; bestMs = ms; }
  }
  return best === null ? null : { issue: best.issue, claimedAt: best.claimedAt, release: best.release };
}

const ageOf = (iso, now) => ageText(msOf(now) - Date.parse(iso));
const releaseWords = (release) => (isReleaseVersion(release) ? `plugin ${release}` : 'no recorded release');

function blockLines({ repo, items, last, engineRelease, now }) {
  const head = `${HEADING} · ${repo}`;
  if (items.length === 0) return [`${head}   none`];
  if (last && last.error) return [head, `  (could not be read: ${last.error})`];
  const oldest = oldestOf(items);
  const waited = oldest.since === null ? '' : `, ${ageOf(oldest.since, now)} ago`;
  const lines = [head, `  ${items.length} ${items.length === 1 ? 'item' : 'items'} · the oldest: #${oldest.number}, ${reasonText(oldest)}${waited}`];
  if (last === null) return [...lines, NO_CLAIM_LINE, STARTS_NO_SESSION];
  const older = isReleaseVersion(engineRelease) && isOlderRelease(last.release, engineRelease);
  const claimed = `  the session lane last claimed an item here ${ageOf(last.claimedAt, now)} ago: #${last.issue}, from ${releaseWords(last.release)}`;
  if (!older) return [...lines, claimed, STARTS_NO_SESSION];
  return [...lines, `${claimed}, older than this engine's ${engineRelease}`, "  A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's."];
}

function summaryLine({ items, last, now }) {
  if (items.length === 0) return `${LEAD}none`;
  const oldest = oldestOf(items);
  const waited = oldest.since === null ? '' : `, ${ageOf(oldest.since, now)}`;
  let tail;
  if (last && last.error) tail = 'the last session claim here could not be read';
  else if (last === null) tail = 'no session claim here in the last 7 days';
  else tail = `the last session claim here ${ageOf(last.claimedAt, now)} ago`;
  return `${LEAD}${items.length} · the oldest #${oldest.number}${waited} · ${tail}`;
}

module.exports = { sinceOf, oldestOf, reasonText, lastSessionClaim, blockLines, summaryLine, LEAD, HEADING };
