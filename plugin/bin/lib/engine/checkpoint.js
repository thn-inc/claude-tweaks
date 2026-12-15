'use strict';
// The item's checkpoint and its files (#6384): items/{repo}-{n}/checkpoint.json, handoff-card.txt, admit.json and
// material.json, each written to a temporary file and renamed. The loop keeps nothing between steps that is not on
// disk, so every step starts from these files; resuming after a stop is the same path as going on.
//
// A move is crash-safe in two writes: `move` writes the checkpoint with the patch and `pending: event` in one write,
// appends the event (skipped when its key is already among the last 200 lines), then writes the checkpoint without
// `pending`. `replayPending` appends a pending event a crash left (same key, so never twice) and clears it; every
// resume calls it before anything else.
//
// `move` reads the checkpoint on disk first, so it throws CheckpointError code CHECKPOINT_DAMAGED (`reason` holds
// CHECKPOINT_INVALID or CHECKPOINT_UNPARSEABLE, `cause` the read error) when that file is damaged, before anything is
// written or appended. A caller that must act on an item whose checkpoint is damaged (hold it, say so) cannot use `move`:
// it appends the event with events.appendEvent and writes a new checkpoint with writeCheckpoint, which overwrites the
// damaged file.
//
// Beside validateCheckpoint, readCheckpoint and writeCheckpoint check the additive keys when present: base, visit,
// starts, branchRemoved, startTree, startCard, ends, engine, bootId, committing, held, tested, reviewed, pending, ending, ciOnMain, question,
// lastAnswer, mergeCommit, allowed, asked, updating, asking, changedAfterMerge (changes carried out after the merge),
// planState (written, ceiling or too-large), planInput (a 64-hex string) and planSize ({tokens, may, parts}): the plan station's record (#7021), splits (a count), splitting (the task a running split replaces, 1 or more), splitFrom (the sha256 of the plan that split began on, a 64-hex string) and planEnds (the plan.write visit's ends kept while a split runs): the plan check's record (#7022),
// tasks ({current, built, trips, itemTrips, from, kept?, split?}: the medium route's build state, one plan task a visit, #7023;
// kept: the files the current task changed before a merge from main moved its from),
// reviewLeft (the change's files a cut or no-room read did not read), reviewFiles (the change's file count at the change read),
// reviewReads ({change, fix}: reads routed for the change and for its fix) and reviewFix ({base, notes, sent}: the commit Review read, #7024;
// each note {id, n, last?, start?, from?, to?, files?, card?, reads?} with from, to, files and card together or not at all, and sent at most notes.length),
// afterAccept (null or {until, offers}: the window an accept verdict opened), ciSeen (null or {commit, runs}: run ids a run-again at CI leaves unread),
// deputyDrafted (null or {ask, hold, answer}: the draft the engine wrote into the question), draftSent (null or true: the draft's answer was carried out),
// standIn (null, {by, answer: true, rule, day, count, markText?, comment?} or {by, answer: false, why, handed?, runs?, limit?}: the stand-in's decision);
// and restarts as a map of "station.step" (plus "silences") to a
// non-negative integer. `startCard` is the card the next or running step starts from (null: it starts with none),
// written in the same checkpoint write as `startTree` so the two never disagree. `bootId` is the boot of the last
// `engine` entry and stays when `engine` is cleared: the boot the recorded processes are of. `ending` is
// null or {reason, commented, claimRunId?, eventDue?, superseded?}: an end without a merge has begun (end.js; reason may be
// `given-back` (#7017), whose `given-back` event also carries `where`, `need` and `points`; `branchRemoved`, true when present, says the branch is deleted); `claimRunId`, when
// present, is the run id of the claim it began under, kept so the retry of a closing comment that did not post can tell a later
// claim from its own; `eventDue`, when present, is true: a stop's `decided` move recorded the end, and its `stopped` event is
// still to be written; `superseded`, when present, is true: that retry found the issue claimed again, so no repeat of the end
// removes `ready` or releases a claim.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { validateCheckpoint, validateEvent, STEPS, HELD_REASONS, STAND_IN_REASONS, GIVEN_BACK_NEEDS, GIVEN_BACK_WHERE, DRAFT_USES, DRAFT_OUTCOMES, BEHIND_STATES, branchFieldErrors } = require('./shapes');
const { completeEvent, appendEvent } = require('./events');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isPositive = (v) => Number.isInteger(v) && v >= 1;
const isStr = (v) => typeof v === 'string';
// A review note's range keys come together: all four present (and typed) or all four absent.
const REVIEW_NOTE_RANGE_KEYS = ['from', 'to', 'files', 'card'];
const isReviewNoteRange = (n) => REVIEW_NOTE_RANGE_KEYS.every((k) => n[k] === undefined)
  || (isStr(n.from) && isStr(n.to) && isStr(n.card) && Array.isArray(n.files) && n.files.every(isStr));
const isReviewNote = (n) => isObject(n) && isStr(n.id) && isPositive(n.n) && (n.last === undefined || (isPositive(n.last) && n.last >= n.n)) && (n.start === undefined || isStr(n.start))
  && (n.reads === undefined || isCount(n.reads)) && (n.partFiles === undefined || (Array.isArray(n.partFiles) && n.partFiles.every(isStr))) && isReviewNoteRange(n)
  && ((n.readFiles === undefined && n.readLeft === undefined) || (isCount(n.readFiles) && Array.isArray(n.readLeft) && n.readLeft.every(isStr)));
const orNull = (check) => (v) => v === null || check(v);
const ANSWERS = ['run-again', 'merge', 'change', 'stop', 'accept', 'take-out'];
// The steps of a take-out (Accept's third answer), in the order they are done and recorded; `unready` comes before `reopened`:
// the labels come off while the issue is still closed.
const TAKE_OUT_STEPS = Object.freeze(['pushing', 'opened', 'ci-green', 'merged', 'unready', 'reopened', 'red']);
const EDIT_LEFT_STEPS = Object.freeze(['labelled', 'reopened', 'released', 'replied']);
// The window an accept verdict opened: {until, offers}.
const isWindow = (v) => isObject(v) && isStr(v.until) && Number.isFinite(Date.parse(v.until)) && Array.isArray(v.offers) && v.offers.length > 0
  && new Set(v.offers).size === v.offers.length && v.offers.every((o) => o === 'change' || o === 'take-out');
// The stand-in's decision (#6813): a yes carries the rule, the day and the day's count; a no carries why no stand-in answered.
const atLeast = (min) => (v) => Number.isInteger(v) && v >= min;
const optional = (check, v) => v === undefined || check(v);
const isStandIn = (v) => isObject(v) && v.by === 'clean-accepts' && optional(atLeast(1), v.comment) && (v.answer === true
  ? atLeast(1)(v.rule) && isStr(v.day) && atLeast(1)(v.count) && optional(isStr, v.markText)
  : v.answer === false && STAND_IN_REASONS.includes(v.why)
    && optional(atLeast(1), v.handed) && optional(atLeast(1), v.runs) && optional(atLeast(0), v.limit)
    && (v.limit === undefined || v.why === 'over-limit')
    && ((v.handed === undefined && v.runs === undefined) || v.why === 'older-rule'));
const STEPS_DEPUTY = ['calling', 'passed', 'failed', 'decided', 'commented', 'refused', 'drafted'];
const isHeld = (v) => HELD_REASONS.includes(v);
// The hold's question as the deputy keeps it from `decided` on, so a refused run-again posts it after a restart.
const isCallDesc = (v) => isObject(v) && isObject(v.where) && isStr(v.where.station) && isStr(v.where.step) && Array.isArray(v.found) && v.found.every(isStr)
  && isStr(v.checked) && optional(isStr, v.cause) && optional(isObject, v.pr);
// The day's spend the call read (#6956): { date, used, limit }.
const isDay = (d) => isObject(d) && /^\d{4}-\d\d-\d\d$/.test(d.date) && [d.used, d.limit].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);
const isDeputyCall = (v) => isObject(v) && atLeast(1)(v.ask) && isHeld(v.hold) && STEPS_DEPUTY.includes(v.step)
  && (v.standIn === null || STAND_IN_REASONS.includes(v.standIn))
  && optional(isStr, v.cause) && optional((a) => a === 'run-again' || a === 'change', v.answer) && optional(isStr, v.note) && optional(isStr, v.why)
  && optional((q) => Array.isArray(q) && q.every(isStr), v.quotes) && optional((p) => typeof p === 'number' && Number.isFinite(p), v.points)
  && optional(orNull(isStr), v.reading) && optional(isStr, v.tally) && optional((f) => Array.isArray(f) && f.length <= 3 && f.every(isStr), v.failing)
  && optional(isStr, v.text) && optional((p) => p === true, v.posted) && optional(isCallDesc, v.desc) && optional(isDay, v.day);
const isWhere = (v) => isObject(v) && isStr(v.station) && isStr(v.step);

// What give-back.js writes onto a `given-back` ending, beside the fields every ending has.
const isGivenBackEnding = (v) => GIVEN_BACK_WHERE.includes(v.where) && GIVEN_BACK_NEEDS.includes(v.need) && orNull(isStr)(v.words) && orNull(isStr)(v.built)
  && typeof v.points === 'number' && Number.isFinite(v.points) && v.points >= 0 && (v.closed === undefined || v.closed === true)
  && (v.route === undefined || isStr(v.route));

// key -> [check, description]; a key is checked only when present.
const ADDITIVE = Object.freeze({
  base: [isStr, 'a string'],
  visit: [isCount, 'a non-negative integer'],
  starts: [isCount, 'a non-negative integer'],
  startTree: [orNull(isStr), 'a string or null'],
  startCard: [orNull(isStr), 'a string or null'],
  ends: [(v) => Array.isArray(v) && v.every((e) => isObject(e) && isStr(e.outcome) && (e.reason === undefined || orNull(isStr)(e.reason)) && (e.card === undefined || orNull(isStr)(e.card))), 'an array of {outcome, reason, card} with string or null reason and card'],
  engine: [orNull((v) => isObject(v) && Number.isInteger(v.pid) && orNull(isStr)(v.bootId)), 'null or {pid, bootId} with a string or null bootId (null: unreadable; lock.js sameBoot)'],
  bootId: [orNull(isStr), 'a string or null'],
  committing: [orNull((v) => isObject(v) && isStr(v.tree) && isStr(v.parent)), 'null or {tree, parent}'],
  held: [orNull((v) => isObject(v) && isStr(v.reason) && isStr(v.text) && (v.question === undefined || isStr(v.question))), 'null or {reason, text, question?} with a string question'],
  tested: [(v) => typeof v === 'boolean', 'a boolean'],
  reviewed: [(v) => typeof v === 'boolean', 'a boolean'],
  pending: [orNull((v) => isObject(v) && isStr(v.key)), 'null or an event with a string key'],
  ending: [orNull((v) => isObject(v) && isStr(v.reason) && typeof v.commented === 'boolean' && (v.claimRunId === undefined || isStr(v.claimRunId))
    && (v.eventDue === undefined || v.eventDue === true) && (v.superseded === undefined || v.superseded === true) && (v.setAside === undefined || typeof v.setAside === 'boolean')
    && (v.reason !== 'given-back' || isGivenBackEnding(v))),
  'null or {reason, commented, claimRunId?, eventDue?, superseded?, setAside?} with eventDue and superseded true and setAside a boolean when present, and for a given-back ending where (plan or build), a need from the given-back needs, words and built (a string or null), points (a number of 0 or more), and closed (true) and route (a string) when present'],
  branchRemoved: [(v) => v === true, 'true'],
  ciOnMain: [orNull(isStr), 'a string or null'],
  question: [orNull((v) => isObject(v) && (v.id === null || (Number.isInteger(v.id) && v.id >= 1)) && HELD_REASONS.includes(v.kind) && Array.isArray(v.offers) && v.offers.every((o) => ANSWERS.includes(o))
    && (v.where === undefined || isWhere(v.where))), 'null or {id, kind, offers, where?} with an integer id of 1 or more, a held reason as kind, offers from run-again, merge, change, stop, accept, take-out and a where of {station, step}'],
  lastAnswer: [orNull((v) => Number.isInteger(v) && v >= 1), 'an integer of 1 or more or null'],
  mergeCommit: [orNull(isStr), 'a string or null'],
  allowed: [orNull((v) => isObject(v) && Array.isArray(v.reasons) && v.reasons.every((r) => HELD_REASONS.includes(r)) && isObject(v.hashes) && Object.entries(v.hashes).every(([r, h]) => HELD_REASONS.includes(r) && isStr(h))), 'null or {reasons, hashes} with held reasons and a string hash per held reason'],
  planState: [(v) => ['written', 'ceiling', 'too-large'].includes(v), 'written, ceiling or too-large'],
  splits: [isCount, 'a non-negative integer'],
  splitting: [(v) => Number.isInteger(v) && v >= 1, 'an integer of 1 or more'],
  splitFrom: [(v) => isStr(v) && /^[0-9a-f]{64}$/.test(v), 'a 64-character hex string'],
  planEnds: [(v) => Array.isArray(v) && v.every((e) => isObject(e) && isStr(e.outcome) && (e.reason === undefined || orNull(isStr)(e.reason)) && (e.card === undefined || orNull(isStr)(e.card))), 'an array of {outcome, reason, card} with string or null reason and card'],
  planInput: [(v) => isStr(v) && /^[0-9a-f]{64}$/.test(v), 'a 64-character hex string'],
  planSize: [(v) => isObject(v) && isCount(v.tokens) && isCount(v.may) && Array.isArray(v.parts) && v.parts.every((p) => isObject(p) && isStr(p.kind) && (p.name === undefined || isStr(p.name)) && isCount(p.tokens)), '{tokens, may, parts} with non-negative integer tokens and may and parts of {kind, name?, tokens}'],
  // #7024, the medium route's Review read; each key is optional and a checkpoint without it reads as no read yet. Written: reviewFiles and reviewLeft by
  // the change read (its started move, or its no-room write; a whole read removes reviewLeft), reviewFix and reviewReads.change by the notes made tasks
  // (noteTrips), each note's start and its from, to, files and card by its task, and a note's reads and reviewReads.fix by its fix read's routing (a fix
  // read's cut rides only on its finished event). reviewLeft is present only after a cut or a no-room read; reviewReads.fix counts the fix reads done, all
  // notes together. Lifetime of all four, against every move that changes the visit or the branch (run-item.js READ_RECORDS_CLEARED removes them):
  // - kept by taskTrip on the item's branch without resetTrips, on a task's own trips (tests-failed, convention-not-read: a note task's tests-failed trip
  //   that tripBack hands it included), so a fix is read from the commit its task began at;
  // - kept by a hold (item-state.js hold, whose move writes none of them) and by a run-again answer to it, which repeats the step with them;
  // - kept by Accept's question (accept.js) and by the question askAgain asks once more (take-out.js): the item stays as merged, read as recorded;
  // - reviewFix's note numbers renumbered by a task split's renumbering write (run-item.js taskPhase, renumberNotesAfterSplit), the tasks' own;
  // - removed by taskTrip with resetTrips (a change answer at a hold, at Accept or in its window), by taskTrip to a fresh branch (Accept's change
  //   re-cuts the branch at made.base, so no recorded fix range names a commit of it), and by taskTrip's trips from Merge (a medium item's ci-red,
  //   and Merge's conflict, which re-cuts the branch: #7023 sends each to a task);
  // - removed by tripBack's small path (a small item's trips);
  // so a changed change is read and sized again.
  reviewLeft: [(v) => Array.isArray(v) && v.every(isStr), 'a list of paths'],
  reviewFiles: [isCount, 'a non-negative integer'],
  reviewReads: [(v) => isObject(v) && isCount(v.change) && isCount(v.fix), '{change, fix} of non-negative integers'],
  reviewFix: [(v) => isObject(v) && isStr(v.base) && isCount(v.sent) && Array.isArray(v.notes) && v.sent <= v.notes.length && v.notes.every(isReviewNote), '{base, notes, sent} with base a string, sent a non-negative integer at most notes.length, and each note {id, n, last?, start?, from?, to?, files?, card?, reads?, partFiles?, readFiles?, readLeft?} with id a string, n of 1 or more, last (when present) n or more, start, from, to and card strings, files, partFiles and readLeft lists of strings, reads and readFiles non-negative integers, from, to, files and card all present or all absent, and readFiles and readLeft both present or both absent'],
  tasks: [(v) => isObject(v) && (v.current === null || isPositive(v.current)) && Array.isArray(v.built) && v.built.every(isPositive) && new Set(v.built).size === v.built.length && isObject(v.trips) && Object.entries(v.trips).every(([k, c]) => /^[1-9][0-9]*$/.test(k) && isCount(c)) && isCount(v.itemTrips) && (v.from === null || isStr(v.from)) && (v.kept === undefined || (Array.isArray(v.kept) && v.kept.every(isStr))) && (v.split === undefined || (isObject(v.split) && isPositive(v.split.n) && isPositive(v.split.of) && v.split.n <= v.split.of)), '{current, built, trips, itemTrips, from, kept?, split?} with current null or a task number of 1 or more, built a list of task numbers, trips a map of task number to a non-negative integer, itemTrips a non-negative integer, from a commit string or null, kept (when present) a list of paths, and split {n, of} of numbers of 1 or more with n at most of, and built with no repeat'],
  asked: [isCount, 'a non-negative integer'],
  updating: [orNull(isStr), 'a string or null'],
  takeOut: [orNull((v) => isObject(v) && TAKE_OUT_STEPS.includes(v.step) && isStr(v.branch) && isStr(v.commit) && Number.isInteger(v.answer) && v.answer >= 1
    && (v.note === undefined || isStr(v.note)) && (v.pr === undefined || Number.isInteger(v.pr)) && (v.mergeCommit === undefined || isStr(v.mergeCommit)) && (v.probed === undefined || isStr(v.probed)) && (v.answeredAt === undefined || isStr(v.answeredAt))),
  'null or {step, branch, commit, answer, answeredAt?, note?, pr?, mergeCommit?, probed?} with a string answeredAt, a step from the take-out steps, string branch, commit, note, mergeCommit and probed, an integer answer of 1 or more and an integer pr'],
  pickup: [orNull((v) => isObject(v) && Number.isInteger(v.answer) && v.answer >= 1 && (v.answeredAt === undefined || isStr(v.answeredAt)) && (v.draftUse === undefined || DRAFT_USES.includes(v.draftUse))), 'null or {answer, answeredAt?, draftUse?} with an integer answer of 1 or more, a string answeredAt and a draftUse from as-written, edited, not-used'],
  verdict: [orNull((v) => v === 'accept' || v === 'changes-requested'), 'null, accept or changes-requested'],
  guardedTouched: [orNull((v) => Array.isArray(v) && v.every(isStr)), 'null or an array of strings'],
  screenTouched: [orNull((v) => Array.isArray(v) && v.every(isStr)), 'null or an array of strings'],
  squashedByEngine: [orNull((v) => typeof v === 'boolean'), 'null or a boolean'],
  asking: [orNull((v) => isObject(v) && Number.isInteger(v.ask) && v.ask >= 1 && HELD_REASONS.includes(v.reason)), 'null or {ask, reason} with an integer ask of 1 or more and a held reason'],
  baseRed: [orNull((v) => isObject(v) && isStr(v.base) && isStr(v.command)), 'null or {base, command} with a string base and command'],
  changedAfterMerge: [isCount, 'a non-negative integer'],
  afterAccept: [orNull(isWindow), 'null or {until, offers} with a string until that Date.parse reads to a time and a non-empty offers of change or take-out with no repeat'],
  standIn: [orNull(isStandIn), 'null or the stand-in\'s decision: {by: clean-accepts, answer: true, rule, day, count, markText?, comment?} with rule, count and comment of 1 or more and markText a string, or {by: clean-accepts, answer: false, why, handed?, runs?, limit?} with a why from the stand-in reasons, handed and runs (only with older-rule) of 1 or more, and limit (only with over-limit) of 0 or more'],
  deputyCall: [orNull(isDeputyCall), 'null or {ask, hold, step, standIn, cause?, answer?, note?, why?, quotes?, points?, reading?, tally?, failing?, text?, posted?, desc?, day?} with an ask of 1 or more, a held reason as hold, a step from calling, passed, failed, decided, commented, refused, drafted, a standIn that is null or one of the stand-in reasons, an answer of run-again or change, at most 3 failing strings, posted true, desc {where, found, checked, cause?, pr?} and day {date, used, limit} with a YYYY-MM-DD date and used and limit of 0 or more'],
  deputyAnswered: [orNull((v) => isObject(v) && atLeast(1)(v.ask) && isHeld(v.hold) && (v.decision === 'run-again' || v.decision === 'change')), 'null or {ask, hold, decision} with an ask of 1 or more, a held reason as hold and a decision of run-again or change'],
  deputyDrafted: [orNull((v) => isObject(v) && atLeast(1)(v.ask) && isHeld(v.hold) && (v.answer === 'run-again' || v.answer === 'change')), 'null or {ask, hold, answer} with an ask of 1 or more, a held reason as hold and an answer of run-again or change'],
  draftSent: [orNull((v) => v === true), 'null or true'],
  branchVisits: [(v) => isObject(v) && isCount(v.behind) && typeof v.updated === 'boolean' && (v.conflictFiles === null || (Number.isInteger(v.conflictFiles) && v.conflictFiles >= 1)), '{behind, updated, conflictFiles} with a non-negative integer behind, a boolean updated and a conflictFiles of null or an integer of 1 or more'],
  branchUpdate: [orNull((v) => isObject(v) && isStr(v.commit)), 'null or {commit} with a string commit'],
  // fields must be ones a `started` event validates with (shapes.js branchFieldErrors), so a stored visit cannot yield a refused event.
  branchVisit: [orNull((v) => isObject(v) && Number.isInteger(v.visit) && v.visit >= 1 && isObject(v.fields) && isStr(v.fields.branchState)
    && (v.fields.conflictFiles === undefined || Number.isInteger(v.fields.conflictFiles)) && (v.fields.cause === undefined || isStr(v.fields.cause))
    && branchFieldErrors(v.fields).length === 0),
  'null or {visit, fields} with an integer visit of 1 or more and fields {branchState, conflictFiles?, cause?} that follow the event rule for the branch fields'],
  editLeft: [orNull((v) => isObject(v) && Array.isArray(v.edits) && v.edits.length >= 1 && v.edits.every(isStr) && (v.step === null || EDIT_LEFT_STEPS.includes(v.step))), 'null or {edits, step} with a non-empty list of string edits and a step of null, labelled, reopened, released or replied'],
  askedEdits: [orNull((v) => Array.isArray(v) && v.every(isStr)), 'null or a list of strings'],
  ciSeen: [orNull((v) => isObject(v) && isStr(v.commit) && Array.isArray(v.runs) && v.runs.every((n) => Number.isInteger(n))), 'null or {commit, runs} with a string commit and integer run ids'],
});

// True while the pending question is the one the deputy drafted (#6956).
const draftAsked = (cp) => Boolean(cp && cp.deputyDrafted && cp.question && cp.held && cp.deputyDrafted.ask === cp.asked && cp.held.reason === cp.deputyDrafted.hold);

// A draft the maintainer sent (draftSent, #6956) is owed its outcome once: the move that settles it (the land, the next hold, the
// end without a merge, a merge by hand) writes `draftOutcome` on its event and clears draftSent in the same move.
// -> { patch, event }, each {} when nothing is owed. `outcome` is one of shapes' DRAFT_OUTCOMES.
function draftOwed(cp, outcome) {
  if (!DRAFT_OUTCOMES.includes(outcome)) throw new Error(`${outcome} is not a draft outcome`);
  return cp && cp.draftSent === true ? { patch: { draftSent: null }, event: { draftOutcome: outcome } } : { patch: {}, event: {} };
}

// What an item's visits have found about its branch against main (#6957): how many started behind, whether the engine
// updated it, and the newest visit's conflict size. A checkpoint without the key reads as the zero value.
const BRANCH_VISITS_ZERO = Object.freeze({ behind: 0, updated: false, conflictFiles: null });
const branchVisitsOf = (cp) => (cp && isObject(cp.branchVisits) ? { ...cp.branchVisits } : { ...BRANCH_VISITS_ZERO });
// Fold one visit's `{ branchState, conflictFiles?, cause? }` into the count; `remembered` is an update an earlier path pushed that no visit event has named yet.
function foldBranchVisit(prev, fields, { remembered = false } = {}) {
  const { behind, updated } = prev || BRANCH_VISITS_ZERO;
  const state = fields.branchState;
  return {
    behind: behind + (BEHIND_STATES.includes(state) ? 1 : 0),
    updated: updated || state === 'brought-up-to-date' || remembered,
    conflictFiles: state === 'conflict' ? (fields.conflictFiles ?? null) : null,
  };
}

function checkpointErrors(checkpoint) {
  const errors = [...validateCheckpoint(checkpoint).errors];
  if (!isObject(checkpoint)) return errors;
  for (const [key, [check, what]] of Object.entries(ADDITIVE)) {
    if (key in checkpoint && !check(checkpoint[key])) errors.push(`${key} must be ${what}`);
  }
  // A `question` with a null id is the deputy's, asked before its comment has an id: only beside a decided call.
  if (isObject(checkpoint.question) && checkpoint.question.id === null && !(isObject(checkpoint.deputyCall) && checkpoint.deputyCall.step === 'decided')) {
    errors.push('question.id may be null only while deputyCall.step is decided');
  }
  if (isObject(checkpoint.restarts)) {
    for (const [k, v] of Object.entries(checkpoint.restarts)) {
      if (!isCount(v)) errors.push(`restarts.${k} must be a non-negative integer`);
    }
  }
  return errors;
}

function named(code, message) {
  const err = new Error(message);
  err.name = 'CheckpointError';
  err.code = code;
  return err;
}

const SAFE_PART = /^[A-Za-z0-9._-]+$/;
function itemDir(dir, repoName, number) {
  if (!SAFE_PART.test(repoName) || repoName === '.' || repoName === '..') throw named('CHECKPOINT_BAD_ITEM', `bad repository name ${JSON.stringify(repoName)}`);
  if (!Number.isInteger(number) || number < 1) throw named('CHECKPOINT_BAD_ITEM', `bad issue number ${JSON.stringify(number)}`);
  return path.join(dir, 'items', `${repoName}-${number}`);
}

const file = (item, name) => path.join(item, name);

function readJson(item, name) {
  const text = files.readText(file(item, name));
  if (text === null) return null;
  try { return JSON.parse(text); } catch (err) {
    throw named('CHECKPOINT_UNPARSEABLE', `${name} does not parse: ${err.message}`);
  }
}

function readCheckpoint(item) {
  const parsed = readJson(item, 'checkpoint.json');
  if (parsed === null) return null;
  const errors = checkpointErrors(parsed);
  if (errors.length) throw named('CHECKPOINT_INVALID', `checkpoint.json is invalid: ${errors.join('; ')}`);
  return parsed;
}

function writeCheckpoint(item, checkpoint, now) {
  const next = { ...checkpoint, at: files.isoOf(now) };
  const errors = checkpointErrors(next);
  if (errors.length) throw named('CHECKPOINT_INVALID', `refusing to write an invalid checkpoint: ${errors.join('; ')}`);
  files.writeJsonAtomic(file(item, 'checkpoint.json'), next);
  return next;
}

// A new object; a patch key set to undefined is removed.
function bump(checkpoint, patch) {
  const out = { ...checkpoint, ...patch };
  for (const key of Object.keys(patch)) if (patch[key] === undefined) delete out[key];
  return out;
}

// -> { checkpoint, event, written }. The event is completed and validated before anything is written.
function move({ dir, itemDir: item, checkpoint, patch = {}, event, now, account, validate }) {
  const full = completeEvent({ event, now, account });
  const verdict = (validate || validateEvent)(full);
  if (!verdict.ok) {
    const err = new Error(`invalid ${full.kind} event: ${verdict.errors.join('; ')}`);
    err.code = 'EVENT_INVALID';
    err.errors = verdict.errors;
    throw err;
  }
  // An earlier move that stopped before its append left `pending` on disk; the passed object may be a stale copy, so
  // the disk is read: that event is appended first, or the next write would overwrite it.
  let onDisk;
  try { onDisk = readCheckpoint(item); } catch (err) {
    if (err.code !== 'CHECKPOINT_INVALID' && err.code !== 'CHECKPOINT_UNPARSEABLE') throw err;
    const blocked = named('CHECKPOINT_DAMAGED', `cannot move: ${err.message}`);
    blocked.reason = err.code;
    blocked.cause = err;
    throw blocked;
  }
  if (onDisk && onDisk.pending) appendEvent({ dir, event: onDisk.pending, now, account, validate });
  const pending = writeCheckpoint(item, bump(checkpoint, { ...patch, pending: full }), now);
  const { written } = appendEvent({ dir, event: full, now, account, validate });
  const done = writeCheckpoint(item, bump(pending, { pending: undefined }), now);
  return { checkpoint: done, event: full, written };
}

// Every checkpoint under dir/items that reads and that the caller's `accept` keeps, in folder order (hidden names skipped); a
// folder whose checkpoint cannot be read is not in the list, its name goes into `damaged` for a caller that must say it. A
// folder with no checkpoint is skipped. Reads only.
function readAll(dir, { accept = () => true, damaged = new Set() } = {}) {
  const out = [];
  for (const name of itemFolders(dir)) {
    try { const cp = readCheckpoint(path.join(dir, 'items', name)); if (cp && accept(cp)) out.push(cp); } catch { damaged.add(name); }
  }
  return out;
}

// A checkpoint's `item` ("owner/repo#N") -> { repo, number }, or null when it is not shaped so.
const itemOf = (key) => { const m = /^(.+)#(\d+)$/.exec(typeof key === 'string' ? key : ''); return m ? { repo: m[1], number: Number(m[2]) } : null; };

// The folder names under dir/items (hidden names skipped), sorted; none when there is no items folder yet.
function itemFolders(dir) {
  try { return fs.readdirSync(path.join(dir, 'items')).filter((n) => !n.startsWith('.')).sort(); } catch { return []; }
}

// The items/{name} folder name that holds an item's checkpoint: "owner/repo#N" -> "repo-N". A checkpoint in another folder is another run's.
const folderNameOf = (key) => key.slice(key.indexOf('/') + 1).replace('#', '-');

// A take-out under way: the engine's own work at Accept, whatever `question` still holds (the question stays until the
// revert pull request is opened). A red one is a question again.
const takingOut = (cp) => Boolean(cp && cp.takeOut && cp.takeOut.step !== 'red');

// An item waiting for the maintainer at Accept, asked or about to be: its last step is Merge's clean-up, no verdict is
// recorded, and no take-out is under way.
const atAccept = (cp) => Boolean(cp && cp.last && phaseOf(cp) === 'accept' && !cp.verdict && !takingOut(cp));

// Whether an item waits for the maintainer: held, at Accept, or with a pending question (held or not), and no take-out under
// way. What admit counts against `waitingForYou` and what `engine status`'s "not admitting" line counts: one predicate, so
// the two never differ.
const waitsForYou = (cp) => Boolean(cp && !takingOut(cp) && (cp.held || cp.question || atAccept(cp)));

// Every readable checkpoint whose item is shaped "owner/repo#N" (itemOf), in folder order: what `engine status`, `engine
// check` and `engine pause` read. `damaged` collects the folder names whose checkpoint cannot be read; they still hold one.
const readItems = (dir, damaged = new Set()) => readAll(dir, { accept: (cp) => itemOf(cp.item) !== null, damaged });

// Which step a checkpoint's `last` leads to next (#6384): a pure function of the checkpoint, read by the step machine
// (run-item.js), by Merge (merge.js phaseOfMerge) and by `engine status`. A routed Review pass (`reviewed`) leads to
// Merge's `open` (#6386), each Merge step to the next, and the last, clean-up, to `accept` (the acceptance part's).
function phaseOf(cp) {
  const { CLAIM, WORKSPACE, PLAN_WRITE, PLAN_CHECK, PLAN_SPLIT, TASK, IMPLEMENT, COMMIT, AFFECTED, READ, OPEN, CI, FACTS, LAND, CLEAN_UP } = STEPS;
  const is = (where) => cp.last.station === where.station && cp.last.step === where.step;
  if (is(CLAIM)) return 'workspace';
  if (is(WORKSPACE)) return cp.route === 'medium' ? 'plan' : 'implement'; // #7021: the medium route plans first
  if (is(PLAN_WRITE)) return cp.planState ? 'plan-check' : 'plan';
  if (is(PLAN_CHECK)) return 'task'; // #7022: the medium route's first build phase
  if (is(PLAN_SPLIT)) return cp.last.try > (cp.ends || []).length ? 'plan-check' : 'split';
  if (cp.route === 'medium') { // #7023: one plan task a visit; the small route's rows below are unchanged
    if (is(TASK)) return cp.last.try > (cp.ends || []).length ? 'task-checks' : 'task';
    if (is(COMMIT)) return 'task-test';
    // test · affected try 0: every task is built and the whole change's Test has not run yet; try 1 (the row below) is a passed one
    if (is(AFFECTED) && cp.last.try === 0) return 'whole-test';
  }
  if (is(IMPLEMENT)) return cp.last.try > (cp.ends || []).length ? 'checks' : 'implement';
  if (is(COMMIT)) return 'test';
  if (is(AFFECTED)) return 'review';
  if (is(READ)) {
    if (cp.last.try <= (cp.ends || []).length) return 'review';
    return cp.reviewed === true ? 'open' : 'route'; // #6385, #6386
  }
  if (is(OPEN)) return 'ci';
  if (is(CI)) return 'facts';
  if (is(FACTS)) return 'land';
  if (is(LAND)) return 'clean-up';
  if (is(CLEAN_UP)) return 'accept';
  return 'unknown';
}

// The medium route's build state (#7023): what tasks holds, with the defaults of a checkpoint written before the key existed.
// Never mutates cp.
function tasksOf(cp) {
  const t = (cp && cp.tasks) || {};
  const out = { current: t.current === undefined ? null : t.current, built: [...(t.built || [])], trips: { ...(t.trips || {}) }, itemTrips: t.itemTrips || 0, from: t.from === undefined ? null : t.from };
  if (t.split !== undefined) out.split = { ...t.split };
  if (t.kept !== undefined) out.kept = [...t.kept];
  return out;
}

// The tasks after task n of a plan of `of` tasks was split so the plan now has `newOf`: later tasks shift by newOf - of
// (zero or negative too), task n itself is dropped from built and trips, itemTrips stay, current and split clear.
function renumberAfterSplit(tasks, { n, of, newOf }) {
  const shift = newOf - of;
  const trips = {};
  for (const [k, c] of Object.entries(tasks.trips || {})) {
    const m = Number(k);
    if (m < n) trips[k] = c;
    else if (m > n) trips[String(m + shift)] = c;
  }
  const built = (tasks.built || []).filter((m) => m !== n).map((m) => (m > n ? m + shift : m));
  const out = { ...tasks, built, trips, itemTrips: tasks.itemTrips || 0, current: null };
  delete out.split;
  delete out.kept;
  return out;
}

// The review notes (reviewFix, #7024) after the same split, numbered as renumberAfterSplit numbers the tasks: the note whose
// tasks hold task n keeps its n (the first task the split made) and its last becomes the last task the split made; a later
// note's n and last shift by newOf - of; an earlier note stays. Written in the write that renumbers the tasks, which clears
// tasks.split, so a repeat never shifts twice. A reviewFix that is absent stays absent.
function renumberNotesAfterSplit(reviewFix, { n, of, newOf }) {
  if (!reviewFix) return reviewFix;
  const shift = newOf - of;
  const notes = reviewFix.notes.map((x) => {
    const end = x.last === undefined ? x.n : x.last;
    if (end < n) return x;
    if (x.n > n) return { ...x, n: x.n + shift, ...(x.last === undefined ? {} : { last: x.last + shift }) };
    const { last: _last, ...rest } = x;
    return end + shift === x.n ? rest : { ...rest, last: end + shift };
  });
  return { ...reviewFix, notes };
}

// The phases (phaseOf values) that start no worker or test command: the half-minute /answer read may run only there (#6806).
const READ_PHASES = Object.freeze(['route', 'open', 'ci', 'facts', 'land', 'clean-up', 'accept']);

// Every resume calls this first. -> { replayed, written, checkpoint } (checkpoint null when the item has none).
function replayPending({ dir, itemDir: item, now, account, validate }) {
  const checkpoint = readCheckpoint(item);
  if (!checkpoint || !checkpoint.pending) return { replayed: false, written: false, checkpoint };
  const { written } = appendEvent({ dir, event: checkpoint.pending, now, account, validate });
  const cleared = writeCheckpoint(item, bump(checkpoint, { pending: undefined }), now);
  return { replayed: true, written, checkpoint: cleared };
}

const readCard = (item) => files.readText(file(item, 'handoff-card.txt'));
const writeCard = (item, text) => files.writeAtomic(file(item, 'handoff-card.txt'), text);
// The restore of a try that started with no card: the file is removed (a link is refused, never followed); absent is fine.
function removeCard(item) {
  const target = file(item, 'handoff-card.txt');
  files.refuseLink(target);
  fs.rmSync(target, { force: true });
}

function readObject(item, name) {
  const parsed = readJson(item, name);
  if (parsed !== null && !isObject(parsed)) throw named('CHECKPOINT_UNPARSEABLE', `${name} is not an object`);
  return parsed;
}
function writeObject(item, name, value) {
  if (!isObject(value)) throw named('CHECKPOINT_INVALID', `${name} must be an object`);
  files.writeJsonAtomic(file(item, name), value);
}
const readAdmit = (item) => readObject(item, 'admit.json');
const writeAdmit = (item, admit) => writeObject(item, 'admit.json', admit);
const readMaterial = (item) => readObject(item, 'material.json');
const writeMaterial = (item, material) => writeObject(item, 'material.json', material);
// What a trip back carries forward of a visit's material: all of it but the engine's one-trip `limit-note` (#7016), which
// only the Build visit it was set for, and a redo of that visit, is handed. run-item.js and the replay harness both call it.
const carriedMaterial = (material) => { const { 'limit-note': _limitNote, ...carried } = material; return carried; };

// The resolved path of an items/{name} folder; refuses any other path (the only kind workspace.remove may act on).
// There is no delete here: a folder a survivor of a worker can write goes only through workspace.remove (rename aside).
function assertItemFolder(item, what = 'the call') {
  const resolved = path.resolve(item);
  if (path.basename(path.dirname(resolved)) !== 'items') throw named('CHECKPOINT_BAD_ITEM', `${what} takes an items/{name} folder`);
  return resolved;
}

module.exports = {
  itemDir, checkpointErrors, readCheckpoint, writeCheckpoint, bump, move, replayPending, readAll, readItems, itemFolders, folderNameOf, itemOf, waitsForYou, draftAsked, draftOwed, atAccept, takingOut, TAKE_OUT_STEPS, EDIT_LEFT_STEPS, phaseOf, tasksOf, renumberAfterSplit, renumberNotesAfterSplit, READ_PHASES,
  readCard, writeCard, removeCard, readAdmit, writeAdmit, readMaterial, writeMaterial, carriedMaterial, assertItemFolder, ADDITIVE, named, readObject, writeObject,
  BRANCH_VISITS_ZERO, branchVisitsOf, foldBranchVisit,
};
