'use strict';
// The Accept station (#6387, storyboard 9): the item's last question, the maintainer's, asked after the merge on the issue the
// merge closed. One code step, `accept · ask`, read from the checkpoint's `question`:
//   no question       -> ask       compose the question from the card, the findings, the events and what Merge recorded,
//                                  post it (or find it posted), put on `accept:pending`, then one move: `question` and a
//                                  `held` event
//   a question        -> wait      read the answers on the issue, then v6's verdict labels; `accept` (or an admin's
//                                  `accept:approved`) and an admin's `accept:changes-requested` are carried out: one move
//                                  with `verdict` and a `decided` event, then the folder removed. `change <note>` claims
//                                  the item, opens the issue again and sends it back to Build on a fresh branch from
//                                  main (carryChange). `take-out <note>` reverts the merge through a pull request
//                                  of its own, one recorded step per pass (takeOutStep). With none of these, an
//                                  `accept:pending` taken off by hand is put back once. No clock, nothing accepts by silence.
//   a verdict         -> finish    a kill after the verdict's move: the folder removed, no second event or reply
//
// The question is the engine's own comment, found again by its own marker line (`engine-accept`), never through `asking`:
// a kill between the post and the move finds the comment on the next pass and posts no second one. The marker has its own
// prefix: `engine-question` markers are a hold's, and `drive` withdraws an `asking` with no hold.
//
// Text. What a model wrote (the card's lines, the findings' texts, the reviewer's reasons) passes s.scrub, then
// redactOrWithhold, then the driver's neutralize (holds.modelWords), then a cut at 200; the whole question passes holds.quiet
// before its marker line, and s.scrub once more as every posted text does. GitHub is read through the labels and comments
// only, never `github.issue`.
const path = require('node:path');
const checkpoint = require('./checkpoint');
const shapes = require('./shapes');
const pulls = require('./pulls');
const issues = require('./issues');
const files = require('./files');
const findings = require('./findings');
const holds = require('./holds');
const workspace = require('./workspace');
const claim = require('./claim');
const facts = require('./facts');
const end = require('./end');
const { latest, PUSH_WAIT } = require('./merge');
const { MAX_AGE_MS } = require('./allowance');
const { WORDS, NOTE_MAX, REPLY, parseAnswer, takesLine, whoseWord, readComment, answerBatch, replier, decidedEvent } = require('./answers');
const { stopped, interruptedEnd, mv, put, endWaits, waitFor, commitMessage, closePullIfOpen, SetupFault, cutAtLine, HELD_EVENT_MAX, printLine } = require('./item-state');
const { redactOrWithhold } = require('../walkthrough/redact');
const { LABELS } = require('../issues/record-vocabulary');

const { ASK } = shapes.STEPS;
const { ACCEPT_PENDING, ACCEPT_APPROVED, ACCEPT_CHANGES_REQUESTED, READY, AUTO_BUILD } = LABELS;
const ACCEPT_OFFERS = Object.freeze(['accept', 'change', 'take-out']);
// The two lines a take-out that cannot land asks once more (storyboard 9), in their order.
const AGAIN_OFFERS = Object.freeze(['change', 'accept']);
// Storyboard 9's column: an answer's usage padded to it, two spaces in.
const USAGE_WIDTH = 28;
const WAITING = 'waiting at Accept for your answer on the issue';

const markerLine = (repoName, number, ask) => `<!-- engine-accept ${repoName}#${number} q${ask} -->`;
const sha7 = (sha) => String(sha || '').slice(0, 7);
const counted = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const capital = (word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

// ---- what the question is made of ----

// This item's events from its last `planned` on (a new run of the item starts with one), in file order; every event of the
// item when there is none. An unreadable line is skipped.
function itemEvents(dir, slug, number) {
  const text = files.readText(path.join(dir, 'events.jsonl'));
  if (text === null) return [];
  return itemEventsOf(shapes.parseEventLines(text).map((l) => l.event), slug, number);
}

// The same, from events already read (every item's, in file order).
function itemEventsOf(all, slug, number) {
  const mine = all.filter((e) => e && typeof e === 'object' && e.repo === slug && e.item === number);
  let from = 0;
  mine.forEach((e, i) => { if (e.kind === 'planned') from = i; });
  return mine.slice(from);
}

// `{Route} route · {S} stations, {trips}, {restarts} · {W} workers`, from the item's events: the planned stations less
// Accept, the trips back with their reasons in first-seen order, the restarts, and the workers (every started worker ends
// in exactly one event carrying a `worker` block, docs/engine-files.md). `route` defaults to the planned event's.
function routeLine(events, route) {
  const planned = events.filter((e) => e.kind === 'planned').pop() || null;
  const name = String(route ?? (planned && planned.route) ?? 'unknown');
  const stations = planned && Array.isArray(planned.stations) ? planned.stations.filter((x) => x !== 'accept').length : 0;
  const reasons = [];
  let trips = 0;
  for (const e of events.filter((x) => x.kind === 'sent-back')) {
    trips += 1;
    const reason = String(e.reason ?? '').replace(/-/g, ' ');
    if (!reasons.includes(reason)) reasons.push(reason);
  }
  const restarts = events.filter((e) => e.kind === 'interrupted' && e.reason === 'engine-restart').length;
  const workers = events.filter((e) => e.worker !== null && typeof e.worker === 'object').length;
  const trip = trips === 0 ? 'no trip back' : `${trips} ${trips === 1 ? 'trip' : 'trips'} back (${reasons.join(', ')})`;
  const restart = restarts === 0 ? 'no restart' : counted(restarts, 'restart');
  return `${capital(name)} route · ${counted(stations, 'station')}, ${trip}, ${restart} · ${counted(workers, 'worker')}`;
}

// The handoff card's Did, Changed and Decided lines: the text after each label, or null. Lines split on \r?\n.
function cardFields(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const field = (label) => { const l = lines.find((x) => x.startsWith(label)); return l === undefined ? null : l.slice(label.length).trim(); };
  return { did: field('Did:'), changed: field('Changed:'), decided: field('Decided:') };
}

// The question, pure: every input is already scrubbed and, where a model wrote it, neutralized by the caller.
// card: { did, changed, decided } | null; notes: the texts left as is; filed: the outside defects' issue numbers;
// guarded: { touched: [paths], allowed } | { why }.
function questionText({ repoName, number, ask, host, slug, pr, mergeCommit, routeLine: route, yes = [], readings = null, card = null, notes = [], filed = [], guarded }) {
  const said = { instruction: 'changing an instruction an agent follows', sensitive: 'touching something sensitive' };
  const yesLines = ['instruction', 'sensitive'].flatMap((kind) => yes.filter((y) => y.kind === kind)
    .map((y) => `The reviewer reads this change as ${said[kind]}: ${y.why === null ? '(its reason held nothing that can be shown)' : `"${y.why}"`}`));
  const changed = card === null ? ['What changed: no card was kept.'] : [
    `What changed: ${card.did ?? 'not said on the card'}${card.changed ? ` (${card.changed})` : ''}`,
    ...(card.decided ? [`Decided along the way: ${card.decided}`] : []),
  ];
  const trimDot = (t) => (t.endsWith('.') ? t.slice(0, -1) : t);
  const notePart = notes.length ? `${counted(notes.length, 'note')} left as is: ${notes.map(trimDot).join('; ')}` : 'no note left as is';
  const filedPart = filed.length ? `${counted(filed.length, 'defect')} found outside this item, filed as ${filed.map((n) => `#${n}`).join(', ')}` : 'No defect found outside this item';
  const readingLine = readings === null ? [] : [
    `The reviewer's readings, a model's and not a check: ${readings.instruction ? 'changes an' : 'changes no'} instruction an agent follows · ${readings.sensitive ? 'touches something' : 'touches nothing'} sensitive.`,
  ];
  let guardedLine;
  if (guarded.why) guardedLine = `Guarded files: not read (${guarded.why}).`;
  else if (guarded.touched.length === 0) guardedLine = 'Guarded files: none touched.';
  else guardedLine = `Guarded files: ${guarded.touched.map(files.codeSpan).join(', ')}${guarded.allowed ? ', allowed by your answer at Merge' : ''}.`;
  const indent = `\n${' '.repeat(USAGE_WIDTH + 2)}`;
  const answerLines = ACCEPT_OFFERS.map((w) => `  ${WORDS[w].usage.padEnd(USAGE_WIDTH)}${WORDS[w].accepting.split('\n').join(indent)}`);
  const body = [
    ...yesLines,
    ...(yesLines.length ? ['  That is a model\'s reading and not a check. Nothing was held for it.'] : []),
    `Built by the engine and already on main: pull request #${pr}, merged as ${sha7(mergeCommit)}`,
    `  https://${host}/${slug}/pull/${pr}/files`,
    route,
    ...changed,
    `Review: ${notePart}. ${filedPart}.`,
    ...readingLine,
    guardedLine,
    '',
    'Your verdict, as the first line of a comment on this issue:',
    ...answerLines,
    'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
  ].join('\n');
  return `${holds.quiet(body)}\n${markerLine(repoName, number, ask)}`;
}

// A model's text as the question shows it, or null when nothing of it is left to read.
function modelLine(s, text) {
  if (typeof text !== 'string') return null;
  const words = holds.modelWords(redactOrWithhold(s.scrub(text)).text);
  return words === null ? null : files.collapse(words, 200);
}

// Everything the question is made of, read from the item's folder and the checkpoint (never the card on main as it is now:
// the merged change may itself have edited its guarded list).
function gather(s, cp, ask) {
  const events = itemEvents(s.dir, s.slug, s.number);
  const read = events.filter((e) => e.kind === 'finished' && e.station === 'review' && e.step === 'read' && e.readings && typeof e.readings === 'object').pop();
  const said = read ? read.readings : null;
  const isYes = (r) => Boolean(r && r.yes === true);
  const yes = said ? ['instruction', 'sensitive'].filter((k) => isYes(said[k])).map((kind) => ({ kind, why: modelLine(s, said[kind].why) })) : [];
  const cardText = checkpoint.readCard(s.itemDir);
  let card = null;
  if (cardText !== null) {
    const f = cardFields(cardText);
    card = { did: modelLine(s, f.did), changed: modelLine(s, f.changed), decided: modelLine(s, f.decided) };
  }
  const doc = findings.readFindings(s.itemDir);
  const all = (doc && doc.findings) || [];
  const notes = all.filter((f) => f.inside && f.state === 'listed').map((f) => modelLine(s, f.text)).filter((t) => t !== null);
  const filed = [...new Set(all.filter((f) => !f.inside && findings.isFiled(f.state)).map((f) => Number(f.state.slice('filed #'.length))))];
  const touched = cp.guardedTouched;
  const guarded = Array.isArray(touched)
    ? { touched: touched.map((p) => files.collapse(s.scrub(p), 200)), allowed: Boolean(cp.allowed && Array.isArray(cp.allowed.reasons) && cp.allowed.reasons.includes('guarded-file')) }
    : { why: 'not recorded at Merge' };
  return {
    repoName: s.slug.split('/')[1], number: s.number, ask, host: s.github.host, slug: s.slug, pr: cp.pr, mergeCommit: cp.mergeCommit,
    routeLine: routeLine(events), yes, readings: said ? { instruction: isYes(said.instruction), sensitive: isYes(said.sensitive) } : null,
    card, notes, filed, guarded,
  };
}

// A line with its columns kept (s.say would collapse them), scrubbed and cut as hold's question lines are.
function sayColumns(s, line) {
  printLine(s, s.scrub(`#${s.number}  ${line}`));
}

// ---- ask ----

// The question posted (or found posted), `accept:pending` put on, then one move. A post or label write that fails is a fault
// of the setup at `accept · ask`, before the move: the next pass finds the posted comment by its marker.
function askAccept(s, cp) {
  const n = (cp.asked || 0) + 1;
  const repoName = s.slug.split('/')[1];
  const text = s.scrub(questionText(gather(s, cp, n)));
  const marker = markerLine(repoName, s.number, n);
  const me = pulls.viewerLogin(s.github);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => c.login === me && String(c.body).split(/\r?\n/).includes(marker));
  // a question found posted is the one asked: its own text goes on the event, not one composed again (a restart since the
  // kill adds an event the route line would count)
  let id;
  let asked = text;
  if (mine) { id = mine.id; asked = mine.body; } else {
    const posted = pulls.postComment(s.github, s.slug, s.number, text);
    if (!posted.ok) throw new SetupFault(`the acceptance question could not be posted: ${posted.detail}`, ASK);
    if (!Number.isInteger(posted.id)) throw new SetupFault('the acceptance question could not be posted: GitHub reported no comment id', ASK);
    id = posted.id;
  }
  const labelled = pulls.addLabel(s.github, s.slug, s.number, ACCEPT_PENDING);
  if (!labelled.ok) throw new SetupFault(`the label ${ACCEPT_PENDING} could not be put on: ${labelled.detail}`, ASK);
  mv(s, { question: { id, kind: 'accept', offers: [...ACCEPT_OFFERS], where: { station: ASK.station, step: ASK.step } }, asked: n },
    { kind: 'held', ...ASK, reason: 'accept', text: cutAtLine(asked, HELD_EVENT_MAX) });
  sayColumns(s, `${'accept'.padEnd(21)}asked on https://${s.github.host}/${s.slug}/issues/${s.number}`);
  return { end: 'merged', reason: null, text: s.scrub(`merged as ${sha7(cp.mergeCommit)} (pull request #${cp.pr}); acceptance is asked on the issue`) };
}

// The second question, pure: a take-out that cannot land. why: { kind: 'unclean', merges: ['#19', ...], pr? } (pr: the revert
// pull request main moved under, left open)
// | { kind: 'red', pr, detail } | { kind: 'no-run', pr, minutes } | { kind: 'hand' } (merged by hand, not as one commit the
// engine can revert) | { kind: 'refused', pr, detail } (GitHub answered the merge call and did not merge) | { kind: 'closed', pr }
// (the revert pull request closed without a merge, by someone). Every input is already scrubbed.
// No merge named (a rename, history the pathspec does not follow): the sentence still names who changed the lines.
const joinAnd = (xs) => (xs.length === 0 ? 'other changes on main' : xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
function againText({ repoName, number, ask, why }) {
  let first;
  if (why.kind === 'hand') first = `The merge of #${number} cannot be taken out by the engine: it was merged by hand, not as a single commit the engine can revert cleanly.`;
  else if (why.kind === 'unclean' && Number.isInteger(why.pr)) first = `The merge of #${number} can no longer be taken out cleanly: ${joinAnd(why.merges)} changed the same lines since its revert, pull request #${why.pr}, was cut. It is left open for reading.`;
  else if (why.kind === 'unclean') first = `The merge of #${number} can no longer be taken out cleanly: ${joinAnd(why.merges)} changed the same lines since.`;
  else if (why.kind === 'refused') first = `GitHub did not merge the revert of #${number}'s merge: pull request #${why.pr}, ${why.detail}. It is left open for reading.`;
  else if (why.kind === 'closed') first = `The revert of #${number}'s merge was closed without a merge: pull request #${why.pr}. Nothing was taken out.`;
  else if (why.kind === 'red') first = `The revert of #${number}'s merge did not pass its CI run: pull request #${why.pr}, ${why.detail}. It is left open for reading.`;
  else first = `The revert of #${number}'s merge started no CI run: pull request #${why.pr}, ${why.minutes} minutes after it was opened. It is left open for reading.`;
  const offers = AGAIN_OFFERS.map((w) => `  ${WORDS[w].usage.padEnd(USAGE_WIDTH)}${WORDS[w].again}`);
  return `${holds.quiet([first, ...offers].join('\n'))}\n${markerLine(repoName, number, ask)}`;
}

// The commits on main since the item's merge that touched the conflicting files, as the merges that made them: `(#N)` at the
// end of a subject names one, anything else is named by its sha7.
function mergesSince(since) {
  const names = since.map((c) => { const m = /\(#([1-9]\d*)\)\s*$/.exec(c.subject); return m ? `#${m[1]}` : sha7(c.sha); });
  return [...new Set(names)];
}

// Whether the item's merge commit, when it has one parent, is the whole pull request: the engine merged it itself (its own
// squash), or the pull request has exactly one commit. A rebase merge by hand of more commits, a merger or a count GitHub does
// not report: no (fail closed).
function singleMerge(s, cp) {
  const pr = pulls.pull(s.github, s.slug, cp.pr);
  if (pr.mergedBy && pr.mergedBy.login === pulls.viewerLogin(s.github)) return true;
  return pr.commits === 1;
}

// The merges that changed the same lines, for a revert pull request GitHub calls unmergeable: a fresh revert of the merge on
// main as it is now conflicts the same way and names them. -> { state: 'conflict', merges } (an array, possibly empty)
// | { state: 'clean' } when the revert applies after all (GitHub's word is stale or not about lines: no question)
// | { state: 'unknown' } when no probe could be made (a branch that names no run, a merge commit the engine would not
// revert): nothing is concluded. The probe's copy is removed even when it throws. Nothing is pushed or written on GitHub.
function mergesOnMain(s, cp, baseRef) {
  const run = workspace.runOf(cp.branch);
  if (!Number.isInteger(run)) return { state: 'unknown' };
  try {
    const cut = workspace.revertOnto({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run, baseRef, mergeCommit: cp.mergeCommit, single: singleMerge(s, cp) });
    if (cut.state === 'conflict') return { state: 'conflict', merges: mergesSince(cut.since) };
    return cut.state === 'reverted' ? { state: 'clean' } : { state: 'unknown' };
  } finally {
    workspace.removeCopy(s.itemDir);
  }
}

// The take-out's second question: found posted by its marker, else posted; then one move. The old question is replaced and
// the answer that started the take-out is used up (`lastAnswer`). A kill between the post and the move finds the post by its
// marker and posts no second. A failed post is a fault of the setup before any move. takeOut: null (an unclean revert: the
// copy is removed, nothing is on GitHub but the question) | the red record (the revert pull request stays open). `later`, when
// given, replies to the later answers of the read the take-out answer came in (each is told the question was answered), once
// the question is posted and before the move: the new question's id is past them, so no pass reads them again.
function askAgain(s, cp, why, { answer, takeOut, later }) {
  const n = (cp.asked || 0) + 1;
  const repoName = s.slug.split('/')[1];
  if (takeOut === null) workspace.removeCopy(s.itemDir);
  const text = s.scrub(againText({ repoName, number: s.number, ask: n, why }));
  const marker = markerLine(repoName, s.number, n);
  const me = pulls.viewerLogin(s.github);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => c.login === me && String(c.body).split(/\r?\n/).includes(marker));
  let id;
  let asked = text;
  if (mine) { id = mine.id; asked = mine.body; } else {
    const posted = pulls.postComment(s.github, s.slug, s.number, text);
    if (!posted.ok) throw new SetupFault(`the second question could not be posted: ${posted.detail}`, ASK);
    if (!Number.isInteger(posted.id)) throw new SetupFault('the second question could not be posted: GitHub reported no comment id', ASK);
    id = posted.id;
  }
  if (typeof later === 'function') later();
  mv(s, { question: { id, kind: 'accept', offers: [...AGAIN_OFFERS], where: { station: ASK.station, step: ASK.step } }, asked: n, lastAnswer: answer, takeOut },
    { kind: 'held', ...ASK, reason: 'accept', text: cutAtLine(asked, HELD_EVENT_MAX) });
  sayColumns(s, `${'accept'.padEnd(21)}asked once more on https://${s.github.host}/${s.slug}/issues/${s.number}`);
  return { end: 'held', reason: 'accept', text: WAITING };
}

// ---- the verdict ----

const REPLY_ACCEPT = Object.freeze({
  accepted: (n) => `Accepted. #${n} is done.`,
  approvedLabel: (n) => `${ACCEPT_APPROVED} was put on by an account with admin rights: taken as /answer accept. #${n} is done.`,
  changesLabel: `${ACCEPT_CHANGES_REQUESTED} was put on by an account with admin rights: the item ends as it stands, with the follow-up record v6 filed.`,
  noteTooLong: (len, max) => `Your note is ${len.toLocaleString('en-US')} characters; a worker is handed at most ${max.toLocaleString('en-US')}. Put the detail in a comment of its own, which the worker is not handed, or on the issue's body, and answer again with a shorter note.`,
});
const ENDED = Object.freeze({ accept: 'accepted: the item is done', 'changes-requested': `ended as it stands: ${ACCEPT_CHANGES_REQUESTED}` });

// v6's own verdict, from the issue's timeline, pure. For each of the two labels, the latest `labeled` row (the highest id) is
// who put on the label that is there now; it counts only when the label is on the issue now, the row is at or after
// `since` (the question's createdAt: a label left from an earlier cycle is no verdict on this question), and its actor is
// an admin (`admin(actor)`) and not the engine's own login. changes-requested wins, as v6's acceptanceOf ranks it. No
// question time, or a row with no time or actor, is no verdict (fail closed).
function verdictFromLabels({ events, labels, me, since, admin }) {
  const from = typeof since === 'string' ? Date.parse(since) : NaN;
  if (Number.isNaN(from)) return null;
  const counts = (label) => {
    if (!labels.includes(label)) return false;
    const last = events.filter((e) => e && e.event === 'labeled' && e.label === label)
      .reduce((a, b) => (a === null || (b.id || 0) > (a.id || 0) ? b : a), null);
    if (!last || !last.actor || !last.actor.login || last.actor.login === me) return false;
    const at = typeof last.createdAt === 'string' ? Date.parse(last.createdAt) : NaN;
    return !Number.isNaN(at) && at >= from && admin(last.actor) === true;
  };
  if (counts(ACCEPT_CHANGES_REQUESTED)) return 'changes-requested';
  if (counts(ACCEPT_APPROVED)) return 'accept';
  return null;
}

// v6's verdict labels on the issue now, read for the question `cp.question` (its createdAt from `all`, the issue's comments)
// -> { labels, verdict: 'accept' | 'changes-requested' | null }. The timeline is read only when a verdict label is on the
// issue. The waiting pass and `engine status` (answers.answerWaits) read it the same way.
function labelVerdict(github, slug, number, cp, all, me) {
  const labels = issues.issueLabels(github, slug, number);
  if (!labels.includes(ACCEPT_APPROVED) && !labels.includes(ACCEPT_CHANGES_REQUESTED)) return { labels, verdict: null };
  const question = all.find((c) => c.id === cp.question.id);
  const verdict = verdictFromLabels({
    events: pulls.issueEvents(github, slug, number), labels, me, since: question ? question.createdAt : null,
    admin: (actor) => whoseWord(github, slug, actor) === 'admin',
  });
  return { labels, verdict };
}

// The item's end at Accept, once its verdict is recorded: its waits ended and its folder removed. A pass that finds the
// verdict recorded (a kill after the move) does only this: no event, no reply.
function finish(s, verdict) {
  const text = ENDED[verdict];
  endWaits(s, 'setup', 'item');
  workspace.remove(s.itemDir);
  sayColumns(s, `${'accept'.padEnd(21)}${text}`);
  return { end: 'accepted', reason: verdict, text };
}

// A verdict carried out. In order: a red take-out's revert pull request closed and its branch deleted (either verdict), the
// label writes (accept only: accept:approved unless an admin's label is the verdict, then accept:pending off), the reply,
// then one move. A failed write is a fault of the setup at `accept · ask` before the move: no reply, the question kept and
// `lastAnswer` where it was, so the next pass carries the same verdict again (each write is safe to repeat, the reply is
// found by its marker).
// A red take-out's revert pull request closed and its branch deleted (both safe to repeat): an answer that ends the item, or
// sends it back to Build, leaves no pull request of its own open.
function closeRevert(s, cp) {
  if (!cp.takeOut || cp.takeOut.step !== 'red') return;
  closePullIfOpen(s, cp.takeOut.pr, ASK);
  const gone = pulls.deleteBranch(s.github, s.slug, cp.takeOut.branch);
  if (!gone.ok) throw new SetupFault(`the revert branch could not be deleted: ${gone.detail}`, ASK);
}

function carryVerdict(s, cp, { verdict, byLabel, replied, lastAnswer }) {
  // either verdict ends the item, and an end leaves no pull request of its own open: the folder holds its only record
  closeRevert(s, cp);
  if (verdict === 'accept') {
    if (!byLabel) {
      const on = pulls.addLabel(s.github, s.slug, s.number, ACCEPT_APPROVED);
      if (!on.ok) throw new SetupFault(`the label ${ACCEPT_APPROVED} could not be put on: ${on.detail}`, ASK);
    }
    const off = pulls.removeLabel(s.github, s.slug, s.number, ACCEPT_PENDING);
    if (!off.ok) throw new SetupFault(`the label ${ACCEPT_PENDING} could not be taken off: ${off.detail}`, ASK);
  }
  replied();
  mv(s, { question: null, verdict, ...(lastAnswer ? { lastAnswer } : {}), takeOut: null }, decidedEvent(ASK, verdict));
  return finish(s, verdict);
}

// `change <note>`, in order: the grant read (an item whose `auto:build` was taken off is not built again: one reply, the
// question stays, never "Carried out" followed by an end for the removed grant); the claim (the issue is the engine's again before it is open, so no queue takes it); the issue
// opened again; `accept:pending` off; a red take-out's revert closed (only once the change is going ahead: a refused change
// leaves it open for reading, as the standing question says); a fresh branch `item/{N}-{run+1}` from main (the
// run is the checkpoint's branch's); the reply; the trip back to Build with the note, the trip count and the worker bound
// started again; then the `decided` event (a kill between the two moves is finished by answers.finishDecided in drive).
// Another run's claim, or a reopen that fails (the claim released first), is one reply: the answer is used up
// (`lastAnswer` past it), the question stays. A failed write otherwise is a fault of the setup at `accept · ask` before
// any move: no reply, the answer read again next pass (the claim is adopted, the reopen and the label removal repeat
// harmlessly, the reply is found by its marker). -> null: the loop goes on.
async function carryChange(s, cp, { id, self, note, tripBack, materialOf, replied, refuse }) {
  const run = workspace.runOf(cp.branch);
  if (!Number.isInteger(run)) throw new SetupFault(`the item's branch names no run: ${files.collapse(String(cp.branch), 100)}`, ASK);
  const takes = takesLine(cp.question.offers);
  if (!issues.issueLabels(s.github, s.slug, s.number).includes(AUTO_BUILD)) {
    refuse(REPLY.notCarried(`the issue has no ${AUTO_BUILD} grant, so the engine does not build it again`, takes));
    put(s, { lastAnswer: self });
    s.say(`the change answer is not carried out: the issue has no ${AUTO_BUILD} grant`);
    return null;
  }
  const who = { github: s.github, slug: s.slug, number: s.number, host: s.machine, machine: s.machineId };
  const claimed = (s.deps.claimIssue || claim.claimIssue)({ ...who, runId: s.ctx.runId, now: s.ctx.now });
  if (!claimed.ok) {
    if (claimed.reason !== 'claimed') throw new SetupFault(`the claim could not be written: ${claimed.detail}`, ASK);
    refuse(REPLY.notCarried('the issue is claimed by another run', takes));
    put(s, { lastAnswer: self });
    s.say(s.scrub(`the change answer is not carried out: ${claimed.detail}`));
    return null;
  }
  if (claimed.labelFailed) s.say(s.scrub(`the claim stands; ${claimed.labelFailed}`));
  const opened = pulls.reopenIssue(s.github, s.slug, s.number);
  if (!opened.ok) {
    const released = claim.releaseClaim({ ...who, runId: s.ctx.runId, reason: 'reopen-failed', now: s.ctx.now });
    if (!released.ok) s.say(s.scrub(`the claim stays: ${released.detail}`));
    refuse(REPLY.notCarried(`the issue could not be opened again (${files.collapse(opened.detail, 200)})`, takes));
    put(s, { lastAnswer: self });
    s.say(s.scrub(`the change answer is not carried out: the issue could not be opened again (${opened.detail})`));
    return null;
  }
  const off = pulls.removeLabel(s.github, s.slug, s.number, ACCEPT_PENDING);
  if (!off.ok) throw new SetupFault(`the label ${ACCEPT_PENDING} could not be taken off: ${off.detail}`, ASK);
  closeRevert(s, cp);
  if (await stopped(s.signal)) return interruptedEnd(s);
  const baseRef = s.github.defaultBranch(s.slug);
  const made = workspace.create({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run: run + 1, baseRef });
  if (made.leftover) s.say(`${made.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  const startTree = workspace.headTree({ exec: s.exec, github: s.github, workDir: made.workDir });
  replied();
  // `question` stays until the decided event below clears it
  const out = tripBack(s, cp, {
    reason: 'change', where: ASK, tryNo: 1, startTree, added: [], resetTrips: true,
    material: () => ({ ...materialOf(s, cp), note }),
    patch: {
      branch: made.branch, base: made.base, commit: made.base, pushed: false, pr: null, ciOnMain: null, allowed: null, mergeCommit: null, guardedTouched: null,
      lastAnswer: id, takeOut: null,
    },
  });
  mv(s, { question: null }, decidedEvent(ASK, 'change'));
  return out;
}

// ---- take-out <note> ----

// `take-out <note>`, one recorded step per pass, read from the checkpoint's `takeOut.step` (each pass returns null after its
// record, so drive's gate runs between steps, and a restart goes on from the recorded step and repeats none):
//   the answer   the revert cut on `revert/{N}-{run}` from main in a fresh working copy; `takeOut` recorded at `pushing`
//                with its commit, then the push (the intent first: a branch head equal to it is the engine's own push)
//   pushing      the branch's head read back: the recorded commit -> the revert pull request opened (or the open one found)
//                and one move with the `decided` event that ends the question; no branch -> the revert cut again; another
//                commit -> a fault of the setup naming it, never opened or merged
//   opened       its own CI run: the latest pull_request run of the card's workflow for the revert commit
//   ci-green     the merge, pinned to the revert commit (a pull request merged already is read back, never merged twice)
//   merged       the revert branch deleted (a failure is said), then `ready` and `accept:pending` off while the issue is
//                still closed: an open issue never carries `ready` with no claim, which a v6 queue pull could take
//   unready      the issue opened again
//   reopened     the end without a merge (end.js): its `stopped` event, its closing comment (the answer's one reply), the
//                release, the folder removed
// A failed write is a fault of the setup at `accept · ask`; the next pass repeats the step it is at. A take-out that cannot
// land (an unclean revert, a red run, no run ten minutes after the open) is asked about once more: askAgain.
const takeOutTitle = (s) => s.scrub(`Revert: ${commitMessage(s)}`);
const sayTakeOut = (s, text) => sayColumns(s, `${'accept'.padEnd(21)}take-out: ${text}`);

// The answer (and a `pushing` whose branch is not on GitHub: a kill before the push). -> null | a result.
async function cutRevert(s, cp, { answer, note, later }) {
  const run = workspace.runOf(cp.branch);
  if (!Number.isInteger(run)) throw new SetupFault(`the item's branch names no run: ${files.collapse(String(cp.branch), 100)}`, ASK);
  const baseRef = s.github.defaultBranch(s.slug);
  const cut = workspace.revertOnto({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run, baseRef, mergeCommit: cp.mergeCommit, single: singleMerge(s, cp) });
  // never a partial revert called a take-out: a merge that is not one commit the engine can revert is asked about once more
  if (cut.state === 'not-single') return askAgain(s, cp, { kind: 'hand' }, { answer, takeOut: null, later });
  if (cut.state === 'conflict') return askAgain(s, cp, { kind: 'unclean', merges: mergesSince(cut.since) }, { answer, takeOut: null, later });
  if (await stopped(s.signal)) return interruptedEnd(s);
  put(s, { takeOut: { step: 'pushing', branch: cut.branch, commit: cut.commit, answer, ...(typeof note === 'string' ? { note } : {}) } });
  const pushed = workspace.pushRevert({ exec: s.exec, github: s.github, workDir: cut.workDir, branch: cut.branch });
  if (!pushed.pushed) throw new SetupFault(`the revert could not be pushed: ${pushed.detail}`, ASK);
  sayTakeOut(s, `the revert of ${sha7(cp.mergeCommit)} pushed on ${cut.branch}`);
  return null;
}

// The head of the revert branch on GitHub, or null when there is no such branch.
function revertHead(s, branch) {
  try { return pulls.branchHead(s.github, s.slug, branch); } catch (err) {
    if (err && err.name === 'GithubError' && err.status === 404) return null;
    throw err;
  }
}

async function openRevert(s, cp) {
  const t = cp.takeOut;
  const head = revertHead(s, t.branch);
  if (head === null) return cutRevert(s, cp, t);
  if (head !== t.commit) throw new SetupFault(`${t.branch} is at ${sha7(head)}, not at the engine's revert ${sha7(t.commit)}; the engine opens and merges only its own`, ASK);
  let pr = pulls.findOpenPull(s.github, s.slug, t.branch);
  const reused = pr !== null;
  if (!pr) {
    const body = s.scrub(`Takes #${s.number} out: reverts ${sha7(cp.mergeCommit)} of pull request #${cp.pr}. Opened by the engine at Accept; the maintainer's reason:\n\n${holds.quiet(t.note ?? '')}`);
    const made = pulls.openPull(s.github, s.slug, { branch: t.branch, base: s.github.defaultBranch(s.slug), title: takeOutTitle(s), body });
    if (!made.ok) throw new SetupFault(`the revert pull request could not be opened: ${made.detail}`, ASK);
    pr = made;
  }
  mv(s, { question: null, lastAnswer: t.answer, takeOut: { ...t, step: 'opened', pr: pr.number } }, decidedEvent(ASK, 'take-out'));
  sayTakeOut(s, `pull request #${pr.number} ${reused ? 'open already' : 'opened'} from ${t.branch}`);
  return null;
}

// As Merge's own CI step reads its pull request's run (merge.js ciStep).
async function revertCi(s, cp) {
  const t = cp.takeOut;
  const pr = pulls.pull(s.github, s.slug, t.pr);
  if (pr.state === 'closed' && !pr.merged) return askAgain(s, cp, { kind: 'closed', pr: t.pr }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
  const { ci } = checkpoint.readAdmit(s.itemDir).projectCard;
  const runs = pulls.runsFor(s.github, s.slug, { workflow: ci.workflow, headSha: t.commit });
  if (runs.some((r) => r.event === 'push')) {
    if (await stopped(s.signal)) return interruptedEnd(s);
    return waitFor(s, 'setup', PUSH_WAIT, { scope: 'repo' });
  }
  // main moved onto the same lines after the revert was cut: GitHub starts no run for it, and it would never merge
  if (pr.mergeable === false) {
    // a clean probe is recorded against main's head (`probed`): a pass where the flag stays false clones again only once main moves
    const base = s.github.defaultBranch(s.slug);
    const head = pulls.branchHead(s.github, s.slug, base);
    if (t.probed !== head) {
      const probe = mergesOnMain(s, cp, base);
      if (probe.state === 'conflict') return askAgain(s, cp, { kind: 'unclean', merges: probe.merges, pr: t.pr }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
      // only a probe that ran and applied is recorded: one that could not run concludes nothing, and the next pass tries again
      if (probe.state === 'clean') put(s, { takeOut: { ...t, probed: head } });
    }
  }
  const run = latest(runs.filter((r) => r.event === 'pull_request'));
  if (!run) {
    const opened = Date.parse(pr.createdAt);
    if (Number.isFinite(opened) && s.now() - opened >= MAX_AGE_MS) {
      return askAgain(s, cp, { kind: 'no-run', pr: t.pr, minutes: Math.floor((s.now() - opened) / 60000) }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
    }
    const text = s.scrub(`waiting for the CI run of the revert, pull request #${t.pr}`);
    sayTakeOut(s, text);
    return { end: 'waiting', reason: 'ci', text };
  }
  const jobs = run.status === 'completed' ? pulls.jobsOf(s.github, s.slug, run.id) : [];
  const verdict = facts.ciVerdict({ run, jobs, job: ci.job });
  if (verdict.state === 'pending') {
    const text = s.scrub(`CI run ${run.id} of the revert, pull request #${t.pr}, has not finished`);
    sayTakeOut(s, text);
    return { end: 'waiting', reason: 'ci', text };
  }
  if (verdict.state === 'green') {
    put(s, { takeOut: { ...t, step: 'ci-green' } });
    sayTakeOut(s, `run ${run.id} of pull request #${t.pr} green`);
    return null;
  }
  return askAgain(s, cp, { kind: 'red', pr: t.pr, detail: `CI run ${run.id} did not pass` }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
}

// A pull request merged already (a kill after the merge call, or a merge by hand) is read back, never merged twice, and is
// recorded only when its head is the engine's revert commit. One closed without a merge is asked about once more, as is a
// merge GitHub answered and refused (a required review, a branch that must be up to date): nothing the next pass repeats.
function mergeRevert(s, cp) {
  const t = cp.takeOut;
  const pr = pulls.pull(s.github, s.slug, t.pr);
  if (pr.state === 'closed' && !pr.merged) return askAgain(s, cp, { kind: 'closed', pr: t.pr }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
  if (pr.merged && pr.headSha !== t.commit) throw new SetupFault(`pull request #${t.pr} was merged at ${sha7(pr.headSha)}, not at the engine's revert ${sha7(t.commit)}; the engine records only its own`, ASK);
  let mergeCommit = pr.merged ? pr.mergeCommit : null;
  if (!pr.merged) {
    const r = pulls.squashMerge(s.github, s.slug, t.pr, { sha: t.commit, title: takeOutTitle(s) });
    if (!r.ok && r.refusal) return askAgain(s, cp, { kind: 'refused', pr: t.pr, detail: files.collapse(r.detail, 200) }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
    if (!r.ok) throw new SetupFault(`GitHub did not merge the revert, pull request #${t.pr}: ${r.detail}`, ASK);
    mergeCommit = r.sha;
  }
  if (typeof mergeCommit !== 'string') throw new SetupFault(`pull request #${t.pr} is merged, but GitHub reported no merge commit`, ASK);
  put(s, { takeOut: { ...t, step: 'merged', mergeCommit } });
  sayTakeOut(s, `pull request #${t.pr} merged as ${sha7(mergeCommit)}`);
  return null;
}

// The branch is deleted here rather than after the merge's record, so a kill between the two still deletes it (a branch
// already gone counts as deleted).
function unready(s, cp) {
  const t = cp.takeOut;
  const gone = pulls.deleteBranch(s.github, s.slug, t.branch);
  if (!gone.ok) s.say(s.scrub(`the revert branch stays: ${gone.detail}`));
  for (const label of [READY, ACCEPT_PENDING]) {
    const off = pulls.removeLabel(s.github, s.slug, s.number, label);
    if (!off.ok) throw new SetupFault(`the label ${label} could not be taken off: ${off.detail}`, ASK);
  }
  put(s, { takeOut: { ...t, step: 'unready' } });
  sayTakeOut(s, `${READY} and ${ACCEPT_PENDING} taken off`);
  return null;
}

function reopen(s, cp) {
  const opened = pulls.reopenIssue(s.github, s.slug, s.number);
  if (!opened.ok) throw new SetupFault(`the issue could not be opened again: ${opened.detail}`, ASK);
  put(s, { takeOut: { ...cp.takeOut, step: 'reopened' } });
  sayTakeOut(s, 'the issue is open again');
  return null;
}

// A recorded take-out's next step (any step but `red`, which is a question). -> null to go on, else the run's result.
async function takeOutStep(s, cp) {
  const { step } = cp.takeOut;
  if (step === 'pushing') return openRevert(s, cp);
  if (step === 'opened') return revertCi(s, cp);
  if (step === 'ci-green') return mergeRevert(s, cp);
  if (step === 'merged') return unready(s, cp);
  if (step === 'unready') return reopen(s, cp);
  if (step === 'reopened') return end.endFor(s, 'take-out');
  throw new SetupFault(`the take-out's step ${files.collapse(String(step), 40)} is not one this engine goes on from`, ASK);
}

// ---- wait ----

// A pass over an item whose question is asked. In order: the comments after the last one read (as answers.carry reads a
// held item's: a reply to each /answer that cannot be carried out, the first answer wins, the later ones of the read are
// told it was answered), then v6's verdict labels, and only then `accept:pending` put back when it was taken off by hand:
// an admin who swapped it for a verdict label is read first, so the put-back never sets it beside a verdict. Nothing else
// is written; no clock is read and nothing accepts by silence.
async function waitingPass(s, cp, { tripBack, materialOf } = {}) {
  const me = pulls.viewerLogin(s.github);
  const all = pulls.comments(s.github, s.slug, s.number);
  const batch = answerBatch(all, cp, me);
  const reply = replier(s, all, me, ASK);
  const { offers } = cp.question;
  let seen = null;
  for (let i = 0; i < batch.length; i++) {
    const c = batch[i];
    const parsed = readComment(s.github, s.slug, c, offers);
    if (parsed.kind === 'not-admin' || parsed.kind === 'unreadable') reply(`c${c.id}`, REPLY.notAdmin);
    else if (parsed.kind === 'edited') reply(`c${c.id}`, REPLY.edited(takesLine(offers)));
    else if (parsed.kind === 'unusable' && Number.isInteger(parsed.length)) reply(`c${c.id}`, REPLY_ACCEPT.noteTooLong(parsed.length, NOTE_MAX));
    else if (parsed.kind === 'unusable') reply(`c${c.id}`, REPLY.unusable(files.collapse(parsed.why, 200), takesLine(offers)));
    else if (parsed.kind === 'answer') {
      if (await stopped(s.signal)) return interruptedEnd(s);
      // its one reply is the end's closing comment; a later answer is told it was answered (answers.lateAnswers) once the
      // decided move puts `lastAnswer` at this one
      const later = () => { for (const l of batch.slice(i + 1)) if (parseAnswer(l.body, offers).kind !== 'none') reply(`c${l.id}`, REPLY.already); };
      if (parsed.word === 'take-out') return cutRevert(s, cp, { answer: c.id, note: parsed.note, later });
      const replied = () => {
        reply(`c${c.id}`, parsed.word === 'accept' ? REPLY_ACCEPT.accepted(s.number) : REPLY.carried(parsed.word));
        later();
      };
      // past the newest comment of the read: the later answers in it were replied to as "already answered" by replied()
      const id = batch[batch.length - 1].id;
      if (parsed.word === 'change') {
        const refuse = (text) => reply(`c${c.id}`, text);
        return carryChange(s, checkpoint.readCheckpoint(s.itemDir), { id, self: c.id, note: parsed.note, tripBack, materialOf, replied, refuse });
      }
      return carryVerdict(s, cp, { verdict: 'accept', byLabel: false, replied, lastAnswer: id });
    }
    seen = c.id;
  }
  if (seen !== null) put(s, { lastAnswer: seen });
  const { labels, verdict } = labelVerdict(s.github, s.slug, s.number, cp, all, me);
  if (verdict !== null) {
    if (await stopped(s.signal)) return interruptedEnd(s);
    const [key, text] = verdict === 'accept' ? ['approved', REPLY_ACCEPT.approvedLabel(s.number)] : ['changes-requested', REPLY_ACCEPT.changesLabel];
    return carryVerdict(s, cp, { verdict, byLabel: true, replied: () => reply(`q${cp.question.id}-${key}`, text) });
  }
  if (!labels.includes(ACCEPT_PENDING)) {
    const labelled = pulls.addLabel(s.github, s.slug, s.number, ACCEPT_PENDING);
    if (!labelled.ok) throw new SetupFault(`the label ${ACCEPT_PENDING} could not be put back: ${labelled.detail}`, ASK);
  }
  if (!s.deps.quietWaits) s.say(`held (accept): ${WAITING}`); // the engine's minute retries say it once
  return { end: 'held', reason: 'accept', text: WAITING, before: true };
}

// ---- the station ----

// The third argument, { tripBack, materialOf } (run-item's, handed on by runMerge), is for the answers.
// -> null to go on, else the run's result.
async function runAccept(s, cp, opts = {}) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  if (cp.verdict) return finish(s, cp.verdict);
  // a take-out under way goes on from its recorded step; a red one is a question, read as any other
  if (cp.takeOut && cp.takeOut.step !== 'red') return takeOutStep(s, cp);
  if (!cp.question) return askAccept(s, cp);
  return waitingPass(s, cp, opts);
}

// ---- what waits for the maintainer ----

// Every item waiting at Accept (checkpoint.atAccept) -> [{ item, since, ageMs }]. `since` is when this cycle's question was
// posted (the item's last `held` event at accept after its last `change` answer: an earlier cycle's question is not this
// one), else the checkpoint's own time; `ageMs` is null when neither time reads. `now` is read here only for the age shown;
// nothing in this module answers a question because of how long it has waited. `checkpoints` and `events` (every item's, in
// file order), when given, are what the caller read already (engine status); otherwise they are read here.
function pendingAccepts({ dir, now, checkpoints = null, events = null }) {
  const at = files.msOf(now);
  const all = events || shapes.parseEventLines(files.readText(path.join(dir, 'events.jsonl')) || '').map((l) => l.event);
  const out = [];
  for (const cp of checkpoints || checkpoint.readItems(dir)) {
    if (!checkpoint.atAccept(cp)) continue;
    const it = checkpoint.itemOf(cp.item);
    if (!it) continue;
    const mine = itemEventsOf(all, it.repo, it.number);
    let from = 0;
    mine.forEach((e, i) => { if (e.kind === 'decided' && e.decision === 'change') from = i + 1; });
    const held = mine.slice(from).filter((e) => e.kind === 'held' && e.station === 'accept').pop();
    const timeOf = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
    const since = timeOf(held && held.at) || timeOf(cp.at) || (typeof cp.at === 'string' ? cp.at : null);
    const ms = since === null ? NaN : at - Date.parse(since);
    out.push({ item: cp.item, since, ageMs: Number.isFinite(ms) ? ms : null });
  }
  return out;
}

// Under an hour `N min`, under 48 hours `N h`, else `N days`.
function ageText(ms) {
  const min = Math.floor(Math.max(0, ms) / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}

module.exports = {
  pendingAccepts, ageText, ACCEPT_OFFERS, AGAIN_OFFERS, USAGE_WIDTH, REPLY_ACCEPT, markerLine, againText, askAgain, itemEvents, routeLine, cardFields, questionText, verdictFromLabels, labelVerdict, askAccept, takeOutStep, runAccept,
};
