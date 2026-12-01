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
//                                  main (carryChange). With none of these, an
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
const { WORDS, NOTE_MAX, REPLY, parseAnswer, takesLine, whoseWord, readComment, answerBatch, replier, decidedEvent } = require('./answers');
const { stopped, interruptedEnd, mv, put, endWaits, closePullIfOpen, SetupFault, cutAtLine, HELD_EVENT_MAX } = require('./item-state');
const { redactOrWithhold } = require('../walkthrough/redact');
const { LABELS } = require('../issues/record-vocabulary');

const { ASK } = shapes.STEPS;
const { ACCEPT_PENDING, ACCEPT_APPROVED, ACCEPT_CHANGES_REQUESTED } = LABELS;
const ACCEPT_OFFERS = Object.freeze(['accept', 'change', 'take-out']);
// The two lines a take-out that cannot land asks once more (storyboard 9), in their order.
const AGAIN_OFFERS = Object.freeze(['change', 'accept']);
// Storyboard 9's column: an answer's usage padded to it, two spaces in.
const USAGE_WIDTH = 28;
const WAITING = 'waiting at Accept for your answer on the issue';
const PRINT_LINE_MAX = 300;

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
  const mine = shapes.parseEventLines(text).map((l) => l.event)
    .filter((e) => e && typeof e === 'object' && e.repo === slug && e.item === number);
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
  if (!s.deps.print) return;
  const shown = files.printable(s.scrub(`#${s.number}  ${line}`));
  s.deps.print(shown.length > PRINT_LINE_MAX ? `${shown.slice(0, PRINT_LINE_MAX - 3)}...` : shown);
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

// `change <note>`, in order: the claim (the issue is the engine's again before it is open, so no queue takes it); the issue
// opened again; `accept:pending` off; a red take-out's revert closed (only once the change is going ahead: a refused change
// leaves it open for reading, as the standing question says); a fresh branch `item/{N}-{run+1}` from main (the
// run is the checkpoint's branch's); the reply; the trip back to Build with the note, the trip count and the worker bound
// started again; then the `decided` event (a kill between the two moves is finished by answers.finishDecided in drive).
// Another run's claim, or a reopen that fails (the claim released first), is one reply: the answer is used up
// (`lastAnswer` past it), the question stays. A failed write otherwise is a fault of the setup at `accept · ask` before
// any move: no reply, the answer read again next pass (the claim is adopted, the reopen and the label removal repeat
// harmlessly, the reply is found by its marker). -> null: the loop goes on.
async function carryChange(s, cp, { id, self, note, tripBack, materialOf, replied, refuse }) {
  const who = { github: s.github, slug: s.slug, number: s.number, host: s.machine, machine: s.machineId };
  const claimed = (s.deps.claimIssue || claim.claimIssue)({ ...who, runId: s.ctx.runId, now: s.ctx.now });
  const takes = takesLine(cp.question.offers);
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
  const made = workspace.create({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run: workspace.runOf(cp.branch) + 1, baseRef });
  if (made.leftover) s.say(`${made.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  const startTree = workspace.headTree({ exec: s.exec, github: s.github, workDir: made.workDir });
  replied();
  // `question` stays until the decided event below clears it
  const out = tripBack(s, cp, {
    reason: 'change', where: ASK, tryNo: 1, startTree, added: [], resetTrips: true,
    material: () => ({ ...materialOf(s, cp), note }),
    patch: {
      branch: made.branch, base: made.base, commit: made.base, pushed: false, pr: null, ciOnMain: null, allowed: null, mergeCommit: null,
      lastAnswer: id, takeOut: null,
    },
  });
  mv(s, { question: null }, decidedEvent(ASK, 'change'));
  return out;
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
  let unread = false;
  for (let i = 0; i < batch.length; i++) {
    const c = batch[i];
    const parsed = readComment(s.github, s.slug, c, offers);
    if (parsed.kind === 'not-admin' || parsed.kind === 'unreadable') reply(`c${c.id}`, REPLY.notAdmin);
    else if (parsed.kind === 'edited') reply(`c${c.id}`, REPLY.edited(takesLine(offers)));
    else if (parsed.kind === 'unusable' && Number.isInteger(parsed.length)) reply(`c${c.id}`, REPLY_ACCEPT.noteTooLong(parsed.length, NOTE_MAX));
    else if (parsed.kind === 'unusable') reply(`c${c.id}`, REPLY.unusable(files.collapse(parsed.why, 200), takesLine(offers)));
    else if (parsed.kind === 'answer') {
      // take-out is not carried out at Accept yet: the comment is left unread, and no label is read past it
      if (parsed.word === 'take-out') { unread = true; break; }
      if (await stopped(s.signal)) return interruptedEnd(s);
      const replied = () => {
        reply(`c${c.id}`, parsed.word === 'accept' ? REPLY_ACCEPT.accepted(s.number) : REPLY.carried(parsed.word));
        for (const later of batch.slice(i + 1)) if (parseAnswer(later.body, offers).kind !== 'none') reply(`c${later.id}`, REPLY.already);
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
  const labels = issues.issueLabels(s.github, s.slug, s.number);
  // the timeline is read only when a verdict label is on the issue; an answer left unread above comes before any label
  if (!unread && (labels.includes(ACCEPT_APPROVED) || labels.includes(ACCEPT_CHANGES_REQUESTED))) {
    const question = all.find((c) => c.id === cp.question.id);
    const verdict = verdictFromLabels({
      events: pulls.issueEvents(s.github, s.slug, s.number), labels, me, since: question ? question.createdAt : null,
      admin: (actor) => whoseWord(s.github, s.slug, actor) === 'admin',
    });
    if (verdict !== null) {
      if (await stopped(s.signal)) return interruptedEnd(s);
      const [key, text] = verdict === 'accept' ? ['approved', REPLY_ACCEPT.approvedLabel(s.number)] : ['changes-requested', REPLY_ACCEPT.changesLabel];
      return carryVerdict(s, cp, { verdict, byLabel: true, replied: () => reply(`q${cp.question.id}-${key}`, text) });
    }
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
  if (!cp.question) return askAccept(s, cp);
  return waitingPass(s, cp, opts);
}

module.exports = {
  ACCEPT_OFFERS, AGAIN_OFFERS, USAGE_WIDTH, REPLY_ACCEPT, markerLine, itemEvents, routeLine, cardFields, questionText, verdictFromLabels, askAccept, runAccept,
};
