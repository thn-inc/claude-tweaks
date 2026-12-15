'use strict';
// A give-back (#7017) is the one ending that is not this file's: run-item.js hands the resume of a checkpoint whose
// `ending.reason` is 'given-back' to give-back.js, which uses `release`, `endWaits` and `ownRunId` from here. This file never
// names give-back.js at load, so the two do not require each other then; `endFor` is for the other reasons (WHY's keys). The one
// exception is a stop that keeps `ready` (`ending.setAside`, #7015): its branch step requires give-back.js's `removeBranch` when it runs.
//
// Every end without a merge leaves the same things (storyboard 11, #6388): one `stopped` event, one closing comment naming
// the kept branch and its last commit, the pull request closed when there is one, the claim released, the item's waits
// ended and its folder (the working copy and the checkpoint) removed. A grant removed from the issue (storyboard 13) is
// the first caller; the Merge part (#6386) reuses this for `stop`, and the acceptance part (take-out.js) for a take-out, once
// its revert is merged, `ready` and `accept:pending` are off and the issue is open again. A take-out's end differs in three
// things: its `stopped` event is at `accept · ask`, the item's own pull request (merged) is not closed, and its closing
// comment and result name the revert pull request and its merge (the checkpoint's `takeOut`). Keep the API small:
//
//   endWithoutMerge({ github, slug, number, dir, itemDir, account, now, host, machine, reason, why, print, scrub?, sayScrub?, exec? })
//     -> { end: 'stopped', reason, text }
//   An item with a checkpoint (a call that finds none touches no claim, pull request or label). `reason` is the stopped
//   event's reason, `why` the clause the comment gives (WHY[reason]), `host`/`machine` this machine's name and id
//   (claim.js), `print` one line out (the item's own `say`). Its steps, in order, are each safe to repeat; `cp.ending` on
//   the checkpoint says the end has begun:
//     1. no `ending`: one move (checkpoint.move) writes `ending: { reason, commented: false }` with the `stopped` event, at
//        `accept · ask` for a take-out (always asked there), else the step the pending question was raised at
//        (`question.where`) when there is one, else at `last`; the same move
//        clears the question and the hold. With `ending` there already, the end is begun and no second event is written,
//        unless `ending.eventDue` is true: a `stop` (an answer or a hand action, answers.js) records the end with its
//        `decided` event in its own move, and this move writes the `stopped` event and drops `eventDue`, so a kill
//        between the two moves loses neither event and a repeat writes neither twice.
//     2. `ending.commented` false: `commented: true` is written first, then the comment posted, so a stop between the two
//        never posts it twice; a failed post writes `commented: false` back and says so. On a retry whose checkpoint has
//        `ending.claimRunId` (step 4 recorded it), the claim is read first: when another live claim stands (the engine's own
//        with another run id, or another machine's; never a tombstone, a stale or an absent one) the issue is active again, so
//        the post, the removal of `ready` and the release (step 4) are skipped, `commented: true` and `superseded: true`
//        are written once step 3's close went through, and step 5 finishes; a repeat that finds `superseded` skips the
//        same without reading the claim again. A claim that cannot be read keeps the folder for the next run.
//     3. a pull request on the checkpoint is closed, before step 2's comment that says it is; a failure does nothing more
//        (the claim, when the end still holds it, and the folder stay), and the next run repeats the end from here.
//        A `stop` then removes `ready` (the item returns to Shape); a removal that fails is said, and the claim and the
//        folder are kept, so the next run repeats the end from here. A stop with `ending.setAside` (#7015, the item was set
//        aside by an admin) keeps `ready`, its one closing comment is SET_ASIDE_REPLY, and, unless superseded, its branch is
//        deleted through give-back.js's `removeBranch` (recorded as `branchRemoved`; a branch already gone counts as deleted);
//        a failure is said, and the claim and the folder are kept, so the next run removes the branch again. A `stop` on a medium
//        item (`cp.route`, #7023) removes its branch the same way, after `ready`. Its closing comment, posted before the delete is tried, says
//        the branch was removed, so a failed delete leaves that line standing until the next run removes it (as the set-aside path).
//     4. the claim is released (claim.releaseClaim never throws, except NoCredentialError). When that fails and the claim is still this machine's,
//        or cannot be read, the folder is left: the next run finds `ending` and repeats from here.
//        When the post failed, the claim's own run id (read before the release) is kept on the checkpoint as
//        `ending.claimRunId`, for step 2's retry; a checkpoint with none retries the post without the claim check.
//        A closing comment that was not posted keeps the folder after the release (step 5 is skipped): its checkpoint is what
//        the next run's step 2 retries from.
//     5. the item's waits are ended, its Build streams copied to `kept-streams/` (a failed copy is said, never stops the end), the
//        unpushed work and the handoff card kept beside them (workspace.keepEndedWork, #6898: a failure is said and the folder is
//        kept, so the next run repeats this step), then the card posted on the issue as the engine's own comment ending in
//        `<!-- engine-card {repo}#{n} -->` (#6955): the one such comment is replaced in place (found by that last line among the
//        engine's own comments, highest id; an edit refused posts a new one), and none on a superseded end. A failure is said
//        naming the kept folder and never keeps the claim or the folder. Then the folder is removed (workspace.remove); a throw
//        is said, and the next run finishes.
//
//   release({ github, slug, number, now, host, machine, reason, runId, print }) -> true when the end may go on to remove the folder
//   endWaits({ dir, slug, number, now, account }); ownRunId({ github, slug, number, now, host, machine }) -> the run id the claim carries, or null
//   The claim's release, the item's waits' end and the claim's run id read: steps 4 and 5's parts, which give-back.js uses too.
//
//   cardComment(card, { repoName, number, scrub? }) -> string | null; cardMarker(repoName, number) -> string
//   The card comment's text (CARD_HEADING, the card's lines as model words, the marker last; null when no line is left to read
//   or there is no card), and its marker line.
//
//   endUnheldClaim({ github, slug, number, dir, account, now, host, machine, claimRunId, print })
//     -> { end: 'stopped', reason: 'grant-removed', text }
//   An engine claim of this machine with no checkpoint on it, whose grant was removed, named with `engine once #N`
//   (storyboard 2: "Removing its grant ends it and releases the claim"). The caller has read the claim as this machine's
//   own; `claimRunId` is its run id. One `stopped` event with no station or step (none was reached), one closing comment,
//   then the release. The event's key is made from the item and the claim's run id, so a stop before the release repeats
//   on the next naming without a second event; a second comment in that narrow window is accepted. A comment that did not post
//   keeps the claim (no release), so the next naming ends it again; a release that fails says the claim is still held.
const crypto = require('node:crypto');
const checkpoint = require('./checkpoint');
const events = require('./events');
const claim = require('./claim');
const issues = require('./issues');
const pulls = require('./pulls');
const workspace = require('./workspace');
const { collapse, oneLine } = require('./files');
const { STEPS } = require('./shapes');
const { LABELS } = require('../issues/record-vocabulary');
const holds = require('./holds');

const WHY = Object.freeze({
  'grant-removed': 'its `auto:build` grant was removed',
  stop: 'it was answered with `stop`, so `ready` is removed and it returns to Shape',
  'take-out': 'it was taken out at Accept',
});
// the clause a set-aside stop prints (its event reason is 'stop'); not in WHY, so endFor refuses 'set-aside' as a reason
const SET_ASIDE_WHY = 'it was set aside by you, so it keeps `ready`';
const SET_ASIDE_REPLY = 'Carried out: set aside by you. The item keeps `ready`.';
const AGAIN = 'If it is admitted again, it starts on a fresh branch from main.';

const lineOf = (why) => `stopped: ${why.replace(/`/g, '')}; nothing was merged`;
const opening = (why) => `The engine has stopped this item: ${why}. Nothing was merged.`;
const sha7 = (sha) => String(sha || '').slice(0, 7);
const takenOut = (reason, cp) => reason === 'take-out' && Boolean(cp && cp.takeOut);
const takenOutLine = (cp) => `taken out: the revert of ${sha7(cp.mergeCommit)} merged as ${sha7(cp.takeOut.mergeCommit)}`;

// The worker's last card, posted on the issue of a stopped item (#6955). Its words are model text under the engine's identity:
// each line goes through the path scrub, redactOrWithhold, a cut of any run of three backticks or tildes to two, holds.modelWords
// (a line with nothing left to read is dropped), the cut again (a removed reference can splice a run together) and a break of
// a link reference definition's `]:` (no line opens a fence or defines a link); quiet runs over the whole; the marker is last.
const CARD_HEADING = 'The last card a worker handed on before this item was stopped (the worker\'s own words, not checked by the engine):';
const cardMarker = (repoName, number) => `<!-- engine-card ${repoName}#${number} -->`;
const cutFences = (t) => t.replace(/`{3,}/g, '``').replace(/~{3,}/g, '~~');
// a line that opens as a link reference definition or footnote definition (after quote and list markers): its `]:` is escaped
const DEFINITION = /^((?:\s*(?:>|[-*+]|\d+[.)]))*\s*)(!?\[[^\]]*\]):/;
function cardComment(card, { repoName, number, scrub = (t) => t }) {
  if (card === null || card === undefined) return null;
  const lines = String(card).split(/\r?\n/).filter((l) => l.trim() !== '')
    .map((l) => holds.publicWords(scrub, l, cutFences))
    .filter((l) => l !== null)
    .map((l) => cutFences(l).replace(DEFINITION, '$1$2\\:'));
  if (lines.length === 0) return null;
  return `${holds.quiet([CARD_HEADING, ...lines].join('\n'))}\n${cardMarker(repoName, number)}`;
}

// The room a detail has on a printed line: the item's say cuts a line at 300 after its "#N " prefix (collapse folds the
// double space; counting "#N  " is a deliberate one-character slack), so what is fixed around the detail (its lead and
// tail) is taken off. The kept folder wins: the detail gives up room first, down to the 3-character "..." mark (the smallest
// room collapse cuts correctly), and only a folder with no room past that mark is cut by the say's 300.
const detailRoom = (number, fixed) => Math.max(300 - `#${number}  `.length - fixed.length, 3);

// The card-failure line: the detail sized to leave the kept clause whole.
function cardFailureLine(number, said, kept) {
  const lead = "the worker's card could not be posted on the issue (";
  return `${lead}${collapse(said, detailRoom(number, lead + `); ${kept}`))}); ${kept}`;
}

// The integration 403 claim.js throws as a NoCredentialError (a 401 goes on up).
const integrationRefusal = (err) => Boolean(err && err.name === 'NoCredentialError' && err.status === 403);

// Step 5's card: posted on the issue, or the engine's own card comment there (found by its marker as the last line, highest id)
// edited in place, so a repeat after a kill posts no second one. A failure is said and never stops the end; a NoCredentialError
// goes on up.
function postCard({ github, slug, number, itemDir, work, print, scrub, sayScrub }) {
  const repoName = slug.split('/')[1];
  let detail;
  let editDetail = null;
  try {
    const body = cardComment(checkpoint.readCard(itemDir), { repoName, number, scrub });
    if (body === null) return;
    const marker = cardMarker(repoName, number);
    const all = pulls.comments(github, slug, number);
    const isMine = pulls.engineMatcher(github, slug);
    const own = all.filter((c) => isMine(c.login) && String(c.body).trimEnd().split(/\r?\n/).pop() === marker);
    const last = own.reduce((a, c) => (a === null || c.id > a.id ? c : a), null);
    if (last !== null) {
      let edited;
      try { edited = pulls.editComment(github, slug, last.id, body); } catch (err) {
        if (!integrationRefusal(err)) throw err;
        edited = { ok: false, detail: oneLine(err.message) }; // an installation token refused its own comment's edit: a refused edit
      }
      if (edited.ok) return;
      editDetail = edited.detail;
      const editLead = "the worker's card could not be edited in place on the issue (";
      const editTail = '); a new comment is posted instead';
      print(`${editLead}${collapse(sayScrub(collapse(editDetail, 200)), detailRoom(number, editLead + editTail))}${editTail}`);
    }
    const posted = pulls.postComment(github, slug, number, body);
    if (posted.ok) return;
    detail = posted.detail;
  } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
    detail = err && err.message ? err.message : String(err);
  }
  const kept = work.kept.includes('handoff-card.txt') ? `it is kept in ${sayScrub(work.keptDir)}` : 'it was not kept';
  // The printed line is cut at 300 (the item's say): the kept folder wins, the detail gives up room first.
  const said = sayScrub(collapse(editDetail === null ? detail : `${editDetail}; ${detail}`, 400));
  print(cardFailureLine(number, said, kept));
}

// A stop that keeps `ready`: the end of a `stop` whose ending was recorded as set aside.
const setAsideEnd = (cp) => Boolean(cp && cp.ending && cp.ending.reason === 'stop' && cp.ending.setAside === true);

// A plain `stop` on a medium item removes its branch (#7023); the comment's branch line and the removal step read this one condition.
const removesBranch = (cp, reason) => reason === 'stop' && Boolean(cp) && cp.route === 'medium' && !setAsideEnd(cp);

function closingComment(cp, why) {
  if (setAsideEnd(cp)) return SET_ASIDE_REPLY;
  if (takenOut(cp.ending.reason, cp)) {
    return [
      `The engine has taken this item out at Accept: pull request #${cp.takeOut.pr} reverted ${sha7(cp.mergeCommit)} and was merged as ${sha7(cp.takeOut.mergeCommit)}.`,
      '`ready` is removed: the item returns to Shape.',
      AGAIN,
    ].join('\n');
  }
  const lines = [opening(why)];
  lines.push(cp.pushed && cp.commit
    ? (removesBranch(cp, cp.ending.reason) ? `Its branch \`${cp.branch}\` was removed.` : `Its branch \`${cp.branch}\` is kept, at ${cp.commit.slice(0, 7)}.`)
    : 'No commit of it was pushed.');
  if (Number.isInteger(cp.pr)) lines.push(`Pull request #${cp.pr} is closed.`);
  lines.push(AGAIN);
  return lines.join('\n');
}

// Release the claim. -> true when the end may go on to remove the folder.
function release({ github, slug, number, now, host, machine, reason, runId, print }) {
  const r = claim.releaseClaim({ github, slug, number, runId: runId || claim.mintRunId(number, now), reason, now, host, machine });
  if (r.ok) {
    if (r.labelFailed) print(`the claim was released; ${collapse(r.labelFailed, 200)}`);
    return true;
  }
  print(collapse(r.detail, 300));
  let seen;
  try { seen = claim.readClaim({ github, slug, number, host, machine, now }); } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
    return false;
  }
  return !(seen.state === 'own' || (seen.state === 'unreadable' && seen.transport));
}

// The run id the claim carries now, for the tombstone and v6's release marker; a claim that is not the engine's own, or whose read
// fails without throwing, has none (the release then mints one and says what it finds). A throw is the caller's.
function ownRunId({ github, slug, number, now, host, machine }) {
  const seen = claim.readClaim({ github, slug, number, host, machine, now });
  return seen.state === 'own' ? seen.runId : null;
}

// Whether another live claim now stands on the issue: a claim whose run id is not the recorded one and that is not a tombstone
// (the engine's own with another run id, or one of another machine). An absent, stale or released claim is not one: nothing
// claimed the issue again, so the closing comment is still true and is posted.
function supersededBy(seen, runId) {
  if (seen.state === 'own') return seen.runId !== runId;
  return seen.state === 'foreign';
}

function endWaits({ dir, slug, number, now, account }) {
  for (const scope of [`item:${slug}#${number}`, `setup:${slug}#${number}`]) events.endWait({ dir, scope, now, account });
}

function endWithoutMerge({ github, slug, number, dir, itemDir, account, now, host, machine, reason, why, print, scrub = (t) => t, sayScrub = (t) => t, exec }) {
  let cp = checkpoint.readCheckpoint(itemDir);
  const aside = setAsideEnd(cp);
  const text = takenOut(reason, cp) ? takenOutLine(cp) : lineOf(aside ? SET_ASIDE_WHY : why);
  const retry = Boolean(cp && cp.ending);
  if (cp && (!cp.ending || cp.ending.eventDue === true)) {
    const begun = cp.ending ? Object.fromEntries(Object.entries(cp.ending).filter(([k]) => k !== 'eventDue')) : { reason, commented: false };
    const at = reason === 'take-out' ? STEPS.ASK : cp.question && cp.question.where ? cp.question.where : cp.last;
    const owed = checkpoint.draftOwed(cp, 'stopped');
    const draft = 'draftOutcome' in owed.event ? owed.event : checkpoint.draftAsked(cp) ? { draftUse: 'not-used' } : {};
    cp = checkpoint.move({
      dir, itemDir, checkpoint: cp,
      patch: { ending: begun, ...owed.patch, ...(cp.question ? { question: null } : {}), ...(cp.held ? { held: null } : {}), worker: null, engine: null },
      event: { kind: 'stopped', repo: slug, item: number, station: at.station, step: at.step, reason, ...draft }, now, account,
    }).checkpoint;
  }
  let postFailed = false; // the checkpoint is what the next run retries the post from: it is kept
  // the claim this end belonged to is gone and another stands: nothing is said, nothing is released. Recorded on `ending`
  // with `commented: true`, so a repeat after that write (a kill, a throw, a folder that was not removed) still knows it.
  let superseded = Boolean(cp && cp.ending && cp.ending.superseded === true);
  if (retry && !superseded && !cp.ending.commented && typeof cp.ending.claimRunId === 'string') {
    const seen = claim.readClaim({ github, slug, number, host, machine, now });
    if (seen.state === 'unreadable') {
      print(`${collapse(seen.detail, 300)}; the next run finishes the end`);
      print(text);
      return { end: 'stopped', reason, text };
    }
    if (supersededBy(seen, cp.ending.claimRunId)) {
      superseded = true;
      print('the closing comment is not posted: the issue has been claimed again since');
    }
  }
  // the pull request is closed before the comment that says so: a close that fails changes nothing more (the claim, when
  // this end still holds it, and the folder stay), and the next run repeats the end from here (a PATCH to a pull request
  // already closed is harmless)
  // a take-out's own pull request is the one Merge landed: it is not closed
  if (cp && Number.isInteger(cp.pr) && reason !== 'take-out') {
    const closed = issues.closePull(github, slug, cp.pr);
    if (!closed.ok) {
      print(`${collapse(closed.detail, 200)}; the next run closes it again`);
      print(text);
      return { end: 'stopped', reason, text };
    }
  }
  // superseded: nothing is left to say. Written only once the close went through, so a close that failed leaves
  // `commented: false` and `claimRunId`, and the next run finds the issue claimed again and retries only the close.
  if (superseded && !cp.ending.superseded) cp = checkpoint.writeCheckpoint(itemDir, { ...cp, ending: { ...cp.ending, commented: true, superseded: true } }, now);
  if (cp && !cp.ending.commented) {
    cp = checkpoint.writeCheckpoint(itemDir, { ...cp, ending: { ...cp.ending, commented: true } }, now);
    const notPosted = () => checkpoint.writeCheckpoint(itemDir, { ...cp, ending: { ...cp.ending, commented: false } }, now);
    let posted;
    // a throw (a credential that cannot be read) is not a post either: the flag is put back before it goes on up
    try { posted = issues.postComment(github, slug, number, closingComment(cp, why)); } catch (err) { notPosted(); throw err; }
    if (!posted.ok) {
      notPosted();
      postFailed = true;
      print(`the closing comment could not be posted (${collapse(posted.detail, 200)}); the next run tries again`);
    }
  }
  if (cp && reason === 'stop' && !aside && !superseded) { // an issue claimed again since is not this end's to take `ready` from
    const removed = pulls.removeLabel(github, slug, number, LABELS.READY);
    if (!removed.ok) {
      print(`${collapse(removed.detail, 200)}; the claim is kept, and the next run removes \`ready\` again`);
      print(text);
      return { end: 'stopped', reason, text };
    }
  }
  // a set-aside stop keeps `ready` and removes the branch; a stop on a medium item removes it with `ready` (#7023: a medium item restarts
  // from main). A branch already gone counts as deleted.
  if (cp && !superseded && (aside || removesBranch(cp, reason))) {
    const removed = require('./give-back').removeBranch({ github, slug, itemDir, ctx: { now } }, cp);
    if (!removed.ok) {
      print(`${collapse(removed.detail, 200)}; the claim is kept, and the next run removes the branch again`);
      print(text);
      return { end: 'stopped', reason, text };
    }
    cp = removed.cp;
  }
  let runId = null;
  let unread = false;
  // With no checkpoint nothing ties a claim on the issue to this end (the end finished, or another run claimed it since):
  // it is left alone. Every caller holds a checkpoint; a claim with none is endUnheldClaim's.
  const owns = cp !== null && !superseded;
  if (owns) {
    try { runId = ownRunId({ github, slug, number, now, host, machine }); } catch (err) {
      if (err && err.name === 'NoCredentialError') throw err;
      unread = true;
      print(collapse(oneLine(err && err.message), 300));
    }
    // the run id the claim carries is kept on the checkpoint, for the retry of a comment that did not post
    if (postFailed && runId) cp = checkpoint.writeCheckpoint(itemDir, { ...cp, ending: { ...cp.ending, commented: false, claimRunId: runId } }, now);
  }
  if (owns && (unread || !release({ github, slug, number, now, host, machine, reason, runId, print }))) {
    print('the claim is still held; the next run releases it');
    print(text);
    return { end: 'stopped', reason, text };
  }
  if (postFailed) { print(text); return { end: 'stopped', reason, text }; }
  endWaits({ dir, slug, number, now, account });
  const work = workspace.keepEndedWork({ exec, github, dir, itemDir, slug, number, reason });
  if (work.failed) {
    print(`the unpushed work could not be kept (${sayScrub(work.failed)}); the item's folder is kept, and the next run finishes the end`);
    print(text);
    return { end: 'stopped', reason, text };
  }
  const kept = workspace.keepBuildStreams({ dir, itemDir, slug, number });
  if (kept.failed) print(`the Build streams could not be kept (${sayScrub(kept.failed)}); the item's folder is removed all the same`);
  if (work.kept.length > 0) {
    const what = work.kept.map((f) => (f === 'work.patch' ? 'the unpushed work (work.patch)' : 'the handoff card')).join(' and ');
    print(`kept ${what} in ${sayScrub(work.keptDir)}`);
  }
  if (!superseded) postCard({ github, slug, number, itemDir, work, print, scrub, sayScrub });
  try { workspace.remove(itemDir); } catch (err) {
    print(`the item's folder could not be removed (${collapse(oneLine(err && err.message), 200)}); the next run finishes the end`);
  }
  print(text);
  return { end: 'stopped', reason, text };
}

function endUnheldClaim({ github, slug, number, dir, account, now, host, machine, claimRunId, print }) {
  const reason = 'grant-removed';
  const why = WHY[reason];
  const text = lineOf(why);
  const key = crypto.createHash('sha256').update(`stopped:${slug}#${number}:${claimRunId}`).digest('hex').slice(0, 16);
  events.appendEvent({ dir, event: { kind: 'stopped', key, repo: slug, item: number, reason }, now, account });
  const body = [opening(why), 'No checkpoint of it was on this machine, so no branch is named.', AGAIN].join('\n');
  const posted = issues.postComment(github, slug, number, body);
  if (!posted.ok) {
    // the claim is what makes the next naming end it again (the event's key keeps that to one event), so it stays
    print(`the closing comment could not be posted (${collapse(posted.detail, 200)}); the claim is kept, so the next \`engine once #${number}\` ends it again`);
    print(text);
    return { end: 'stopped', reason, text };
  }
  if (!release({ github, slug, number, now, host, machine, reason, runId: claimRunId, print })) print('the claim is still held; the next run releases it');
  print(text);
  return { end: 'stopped', reason, text };
}

// endWithoutMerge for the step machine's item state `s` (item-state.js makeState): the call run-item.js, merge.js and
// answers.js make, with `why` from WHY.
// A reason WHY has no line for (a given-back ending among them) is refused rather than taken down the stop path.
const endFor = (s, reason) => {
  if (!Object.prototype.hasOwnProperty.call(WHY, reason)) throw new Error(`endFor has no end for '${reason}'`);
  return endWithoutMerge({
    github: s.github, slug: s.slug, number: s.number, dir: s.dir, itemDir: s.itemDir, account: s.account, now: s.ctx.now,
    host: s.machine, machine: s.machineId, reason, why: WHY[reason], print: s.say, scrub: s.scrub, sayScrub: s.sayScrub, exec: s.exec,
  });
};

module.exports = { WHY, SET_ASIDE_WHY, SET_ASIDE_REPLY, CARD_HEADING, cardMarker, cardComment, cardFailureLine, detailRoom, endWithoutMerge, endUnheldClaim, endFor, release, endWaits, ownRunId };
