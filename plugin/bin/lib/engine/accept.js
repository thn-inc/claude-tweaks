'use strict';
// The Accept station (#6387, storyboard 9): the item's last question, the maintainer's, asked after the merge on the issue the
// merge closed. One code step, `accept · ask`, read from the checkpoint's `question`:
//   no question       -> ask       compose the question from the card, the findings, the events and what Merge recorded,
//                                  post it (or find it posted), put on `accept:pending`, then one move: `question` and a
//                                  `held` event
//   a question        -> wait      read the answers on the issue, then v6's verdict labels; `accept` (or an admin's
//                                  `accept:approved`) and an admin's `accept:changes-requested` are carried out: one move
//                                  with `verdict` and a `decided` event, then the folder removed (a
//                                  changes-requested) or only the working copy removed, the folder kept for the
//                                  window (an accept, #6810). `change <note>` claims the item, opens
//                                  the issue again and sends it back to Build on a fresh branch from
//                                  main (carryChange). `take-out <note>` reverts the merge through a pull request
//                                  of its own, one recorded step per pass (take-out.js, takeOutStep). With none of these, an
//                                  `accept:pending` taken off by hand is put back once. No clock, nothing accepts by silence.
//   a verdict         -> finish    a kill after a changes-requested move: the folder removed, no second event or reply; an accept
//                                  keeps its checkpoint for the window (afterAccept) and removes only the working copy (#6810)
//   an accept, edit   -> edit-left an accept that left an edit for the maintainer (#7019) first finishes its `editLeft` steps,
//                                  one recorded per write: `edit-left` on, the issue opened again, the claim released, the reply
//   an accept, open   -> window    before `afterAccept.until`: an admin's `/answer change` (once after the merge) or
//                                  `/answer take-out` is carried out as at the question; any other /answer gets one reply
//   an accept, closed -> closing   at or after `until`: answers created before it are read as the window reads them, every
//                                  later one gets one reply that the window is closed; with none carried out the item ends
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
const about = require('./about');
const question = require('./question');
const workspace = require('./workspace');
const report = require('./report');
const planModule = require('./plan');
const { redactOrWithhold, WITHHELD_TEXT } = require('../walkthrough/redact');
const claim = require('./claim');
const standInModule = require('./stand-in');
const settingsModule = require('./settings');
const { WORDS, NOTE_MAX, REPLY, takesLine, whoseWord, readComment, answerBatch, engineOf, replier, decidedEvent, pickupOf, behindOf, interruptedCarry, otherReplies, refusalKey, parseAnswer, answerHead } = require('./answers');
const { buildGrantOf, stopped, interruptedEnd, mv, put, endWaits, SetupFault, cutAtLine, HELD_EVENT_MAX } = require('./item-state');
const { LABELS } = require('../issues/record-vocabulary');
const { AGAIN_OFFERS, USAGE_WIDTH, WAITING, markerLine, sha7, sayColumns, againText, askAgain, closeRevert, cutRevert, takeOutStep, redRevertMerged } = require('./take-out');

const { ASK } = shapes.STEPS;
const { ACCEPT_PENDING, ACCEPT_APPROVED, ACCEPT_CHANGES_REQUESTED, AUTO_BUILD, EDIT_LEFT } = LABELS;
const ACCEPT_OFFERS = Object.freeze(['accept', 'change', 'take-out']);
// After one change a further change is a new item (#6810): the question no longer offers it.
const CHANGED_ONCE_LINE = 'Changed once after its merge. A further change is a new item.';
const hasChangedOnce = (cp) => (cp.changedAfterMerge || 0) >= 1;
const ACCEPT_RULE = 'accept, when the change on main is what you asked for; change or take out, with a note, when it is not.';
const ACCEPT_RULE_CHANGED_ONCE = 'accept, when the change on main is what you asked for; take out, with a note, when it is not.';
const NO_TEXT = 'a note whose text cannot be shown';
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
// The medium route reads `{Route} route · {S} stations, {T} tasks, {trips}, {restarts} · {W} workers` and a second line
// `  · {P} points` (or `  · points not known`), P from `extra.points` ({ points }). T is the latest task.of among the events,
// never read from plan.json, so a missing plan still shows it. Only the medium route words a finding trip "a finding",
// so a small item's comment stays byte-identical.
function routeLine(events, route, extra) {
  const planned = events.filter((e) => e.kind === 'planned').pop() || null;
  const name = String(route ?? (planned && planned.route) ?? 'unknown');
  const medium = name === 'medium';
  const stations = planned && Array.isArray(planned.stations) ? planned.stations.filter((x) => x !== 'accept').length : 0;
  const reasons = [];
  let trips = 0;
  for (const e of events.filter(shapes.isTripBack)) {
    trips += 1;
    const reason = medium && e.reason === 'finding' ? 'a finding' : String(e.reason ?? '').replace(/-/g, ' ');
    if (!reasons.includes(reason)) reasons.push(reason);
  }
  const restarts = events.filter((e) => e.kind === 'interrupted' && e.reason === 'engine-restart').length;
  const workers = events.filter((e) => e.worker !== null && typeof e.worker === 'object').length;
  const trip = trips === 0 ? 'no trip back' : `${trips} ${trips === 1 ? 'trip' : 'trips'} back (${reasons.join(', ')})`;
  const restart = restarts === 0 ? 'no restart' : counted(restarts, 'restart');
  if (!medium) return `${capital(name)} route · ${counted(stations, 'station')}, ${trip}, ${restart} · ${counted(workers, 'worker')}`;
  let tasks = 0;
  for (const e of events) if (e.task !== null && typeof e.task === 'object' && Number.isInteger(e.task.of)) tasks = e.task.of;
  const pointsLine = extra && Number.isFinite(extra.points) ? `${extra.points.toFixed(2)} points` : 'points not known';
  return `Medium route · ${counted(stations, 'station')}, ${counted(tasks, 'task')}, ${trip}, ${restart} · ${counted(workers, 'worker')}\n  · ${pointsLine}`;
}

// The plan's task titles as lines: `The plan: 1 {title} · 2 {title} ...`, filled greedily to 110 characters (indent counted),
// broken at a space, never directly after a `·`, each continuation indented two spaces. Titles come already cleaned.
const PLAN_WIDTH = 110;
function planLines(titles) {
  if (!Array.isArray(titles) || titles.length === 0) return [];
  const words = ['The', 'plan:'];
  titles.forEach((title, i) => {
    const w = String(title).split(/\s+/).filter((x) => x !== '');
    w[0] = `${i > 0 ? '· ' : ''}${i + 1} ${w[0] ?? ''}`;
    words.push(...w);
  });
  // a standalone `·` word joins the word after it, whichever title that is, so no line can end on it (only the very last word stays alone)
  const glued = [];
  for (const x of words) {
    if (glued.length > 0 && glued[glued.length - 1] === '·') glued[glued.length - 1] = `· ${x}`;
    else glued.push(x);
  }
  const lines = [glued[0]];
  for (const word of glued.slice(1)) {
    const last = lines[lines.length - 1];
    if (last.length + 1 + word.length <= PLAN_WIDTH) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(`  ${word}`);
  }
  return lines;
}

// The handoff card's Did, Changed and Decided lines: the text after each label, or null. Lines split on \r?\n.
// Its own one-line read, not about.cardSections: the question's What changed line and the stand-in's comment read each label's first
// line and must stay byte-equal (#6954 Gotchas). Open and Status come from about.cardSections.
function cardFields(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const field = (label) => { const l = lines.find((x) => x.startsWith(label)); return l === undefined ? null : l.slice(label.length).trim(); };
  return { did: field('Did:'), changed: field('Changed:'), decided: field('Decided:') };
}

// The question, pure: every input is already scrubbed and, where a model wrote it, neutralized by the caller.
// card: { did, changed, decided } | null; notes: the texts left as is; filed: the outside defects' issue numbers;
// guarded: { touched: [paths], allowed } | { why }; block: the event's `question` block (its lines go after the guarded line).
// The question's fact lines (what the reviewer read, the route, what changed, the review, the guarded files, the item's branch),
// shared with the stand-in's comment: `head` goes before the lines about the merge, `tail` after them. `branch`: holds.branchLinesOf
// the checkpoint (#6957): its branchVisits, which the question's held move resets, and a remembered update.
function factLines({ routeLine: route, plan = [], findingsUnread = false, yes = [], readings = null, card = null, notes = [], filed = [], guarded, branch = [], reviewRead = null }) {
  const said = { instruction: 'changing an instruction an agent follows', sensitive: 'touching something sensitive' };
  const yesLines = ['instruction', 'sensitive'].flatMap((kind) => yes.filter((y) => y.kind === kind)
    .map((y) => `The reviewer reads this change as ${said[kind]}: ${y.why === null ? '(its reason held nothing that can be shown)' : `"${y.why}"`}`));
  const changed = card === null ? ['What changed: no card was kept.'] : [
    `What changed: ${card.did ?? 'not said on the card'}${card.changed ? ` (${card.changed})` : ''}`,
    ...(card.decided ? [`Decided along the way: ${card.decided}`] : []),
  ];
  const trimDot = (t) => (t.endsWith('.') ? t.slice(0, -1) : t);
  const notePart = notes.length ? `${counted(notes.length, 'note')} left as is: ${notes.map(trimDot).join('; ')}` : 'no note left as is';
  // the medium route's read (#7024): { of, left: [paths], fixed, fixLeft? } puts what one read covered, and the notes made tasks, before
  // the notes, and each fix read that left files unread ({ n, of, left }) after them; null is the small route's line
  const readPart = reviewRead === null ? [] : [reviewRead.left.length === 0 ? 'the whole change in one read'
    : `${reviewRead.of - reviewRead.left.length} of ${reviewRead.of} files read in one read; not read: ${reviewRead.left.join(', ')}`,
  ...(reviewRead.fixed > 0 ? [reviewRead.fixed === 1 ? '1 note made a task and fixed' : `${reviewRead.fixed} notes made tasks and fixed`] : [])];
  const fixPart = ((reviewRead && reviewRead.fixLeft) || []).map(({ n, of, left }) => (
    `the fix of task ${n} ${of === left.length ? 'not read' : 'read in part'}: ${of - left.length} of ${of} files read; not read: ${left.join(', ')}`));
  const reviewParts = [...readPart, notePart, ...fixPart].join(' · ');
  // findings that could not be read: what the read covered comes from the checkpoint, so it is still said
  const unreadLine = `Review: ${[...readPart, ...fixPart, 'the review\'s findings could not be read'].join(' · ')}.`;
  const filedPart = filed.length ? `${counted(filed.length, 'defect')} found outside this item, filed as ${filed.map((n) => `#${n}`).join(', ')}` : 'No defect found outside this item';
  const readingLine = readings === null ? [] : [
    `The reviewer's readings, a model's and not a check: ${readings.instruction ? 'changes an' : 'changes no'} instruction an agent follows · ${readings.sensitive ? 'touches something' : 'touches nothing'} sensitive.`,
  ];
  let guardedLine;
  if (guarded.why) guardedLine = `Guarded files: not read (${guarded.why}).`;
  else if (guarded.touched.length === 0) guardedLine = 'Guarded files: none touched.';
  else guardedLine = `Guarded files: ${guarded.touched.map(files.codeSpan).join(', ')}${guarded.allowed ? ', allowed by your answer at Merge' : ''}.`;
  return {
    head: [...yesLines, ...(yesLines.length ? ['  That is a model\'s reading and not a check. Nothing was held for it.'] : [])],
    tail: [route ?? 'The route could not be read.', ...plan, ...changed, findingsUnread ? unreadLine : `Review: ${reviewParts}. ${filedPart}.`, ...readingLine, guardedLine, ...branch],
  };
}

function questionText({ repoName, number, ask, host, slug, pr, mergeCommit, offers = ACCEPT_OFFERS, changedOnce = false, block = null, edits = [], ...rest }) {
  const { head, tail } = factLines(rest);
  // the worker's open note and status, after the What changed line (the stand-in's comment shares factLines and has neither)
  const card = rest.card || {};
  const workerLines = [...(card.open ? [`Left open, in the worker's words: "${card.open}"`] : []), ...(card.status ? [`The worker's status: ${card.status}`] : [])];
  // factLines always emits a What changed: line, on both card branches
  tail.splice(tail.findIndex((l) => l.startsWith('What changed:')) + 1, 0, ...workerLines);
  // the edits left for the maintainer (#7019), directly after the Review line factLines always emits
  tail.splice(tail.findIndex((l) => l.startsWith('Review:')) + 1, 0, ...leftForYouLines(edits));
  const indent = `\n${' '.repeat(USAGE_WIDTH + 2)}`;
  const answerWords = block === null ? offers : block.answers.map((r) => r.word);
  const answerLines = answerWords.map((w) => `  ${WORDS[w].usage.padEnd(USAGE_WIDTH)}${WORDS[w].accepting.split('\n').join(indent)}`);
  const body = [
    ...head,
    `Built by the engine and already on main: pull request #${pr}, merged as ${sha7(mergeCommit)}`,
    `  https://${host}/${slug}/pull/${pr}/files`,
    ...tail,
    ...(block === null ? [] : question.lines(block, { accepting: true })),
    '',
    ...(changedOnce ? [CHANGED_ONCE_LINE] : []),
    'Your verdict, as the first line of a comment on this issue:',
    ...answerLines,
    'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
  ].join('\n');
  return `${holds.quiet(body)}\n${markerLine(repoName, number, ask)}`;
}

// The mark, or the fail-closed one when it cannot be worked out: a throw from `markOf`, or a result that is no mark, never stops
// the question (#6813); the stand-in reads it as "needs reading" and the question shows it as not read.
const isMark = (m) => m !== null && typeof m === 'object' && typeof m.needsReading === 'boolean' && Array.isArray(m.why) && m.why.every((c) => question.MARK_TEXT[c] !== undefined);
const failedMark = () => ({ needsReading: true, why: ['not-read'] });
function markOfFailClosed(inputs) {
  let mark = null;
  try { mark = question.markOf(inputs); } catch { mark = null; }
  return isMark(mark) ? mark : failedMark();
}

// A model's text as the question shows it, or null when nothing of it is left to read.
function modelLine(s, text) {
  if (typeof text !== 'string') return null;
  const words = holds.publicWords(s.scrub, text);
  return words === null ? null : files.collapse(words, 200);
}

// ---- the edit left for the maintainer (#7019) ----

const LEFT_FOR_YOU = 'Left for you, which no worker may do: ';
const EDIT_ON_GITHUB = ' (an edit on GitHub).';
const EDIT_UNSHOWN = 'an edit whose words cannot be shown';

// The edits a set of cards names for the maintainer: every card's parsed need that is a github edit and that no done-when
// line depends on, its words, identical words collapsed, first seen first. Pure. The contract is the parsed shape
// { need, words, doneWhen } of "Limits table and the Needs line" (#7016); the plan's tasks ({ word, words, doneWhen: [] }) join
// the list once "Planner visit and its plan" writes them, not before.
function collectEdits(cardTexts) {
  const out = [];
  for (const text of cardTexts) {
    const parsed = shapes.cardNeed(text);
    if (parsed !== null && parsed.need === shapes.NEED_GITHUB && parsed.doneWhen === false && !out.includes(parsed.words)) out.push(parsed.words);
  }
  return out;
}

// One line per edit, then once the explanation; nothing when there is no edit.
function leftForYouLines(edits) {
  if (edits.length === 0) return [];
  return [
    ...edits.map((words) => `${LEFT_FOR_YOU}${words}${EDIT_ON_GITHUB}`),
    `  No done-when line depends on it. After accept this issue stays open, labelled \`${EDIT_LEFT}\`, until you close it.`,
  ];
}

// The words of every Left-for-you line of a body (the question the engine posted).
function leftForYouOf(body) {
  return String(body).split(/\r?\n/).filter((l) => l.startsWith(LEFT_FOR_YOU) && l.endsWith(EDIT_ON_GITHUB)).map((l) => l.slice(LEFT_FOR_YOU.length, l.length - EDIT_ON_GITHUB.length));
}

// An edit's words as the question shows them: scrub, redact, the reference-keeping model-words path, cut at 200. A bare #N stays
// (the maintainer needs the issue the edit is on); mentions are still neutralized.
function editWords(s, words) {
  const kept = holds.publicWordsKeepingRefs(s.scrub, words);
  return kept === null ? EDIT_UNSHOWN : holds.cutWords(kept); // holds' cut keeps a code point and an escape whole
}

// The edits to list at this item's Accept: none unless the admitted plan was wider (the setting line as it was at admission,
// never as it is now). A failed read throws; its callers decide.
// A missing admit.json (an item admitted before it was written) is not wider: no edits, not a failed read.
function editsLeftOf(s) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  if (!admitted || admitted.wider !== true) return [];
  return collectEdits([checkpoint.readCard(s.itemDir)]).map((words) => editWords(s, words));
}

// The plan's task titles as the comment shows them, or null when there is no plan; a read that cannot be made throws.
function planTitles(s) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  if (!admitted || !admitted.issue) return null;
  const plan = planModule.readPlan(s.itemDir, { doneWhenCount: planModule.doneWhenLines(admitted.issue.body).length });
  if (plan === null) return null;
  return plan.tasks.map((t) => {
    const raw = redactOrWithhold(s.scrub(t.title)).text; // withheld is read off the raw redaction, as plan.js and findings.js read it
    const words = raw === WITHHELD_TEXT ? null : holds.modelWords(raw);
    return files.collapse(words === null ? planModule.CANNOT_SHOW : words, 80);
  });
}

// Everything the question is made of, read from the item's folder and the checkpoint (never the card on main as it is now:
// the merged change may itself have edited its guarded list).
function gather(s, cp, ask) {
  // a read of the mark's inputs that throws fails the mark closed (#6813): the question is still composed, as "needs reading"
  let unread = false;
  const failed = new Set();
  const readOr = (fn, fallback, name) => { try { return fn(); } catch { unread = true; failed.add(name); return fallback; } };
  const events = readOr(() => itemEvents(s.dir, s.slug, s.number), [], 'events');
  // the medium route's points and plan lines (#7025): display only, so a failed read never touches the mark
  const lastPlanned = events.filter((e) => e.kind === 'planned').pop();
  const route = lastPlanned ? lastPlanned.route : undefined; // derived once; routeLine takes it as its own default would
  const medium = route === 'medium';
  let points = null;
  let plan = [];
  if (medium) {
    try { points = report.itemPoints({ dir: s.dir, events }); } catch { points = null; }
    try { plan = planLines(planTitles(s)); } catch { plan = []; }
  }
  const read = events.filter((e) => e.kind === 'finished' && e.station === 'review' && e.step === 'read' && e.readings && typeof e.readings === 'object').pop();
  const said = read ? read.readings : null;
  const isYes = (r) => Boolean(r && r.yes === true);
  const yes = said ? ['instruction', 'sensitive'].filter((k) => isYes(said[k])).map((kind) => ({ kind, why: modelLine(s, said[kind].why) })) : [];
  const cardText = readOr(() => checkpoint.readCard(s.itemDir), null, 'card');
  let card = null;
  if (cardText !== null) {
    const f = cardFields(cardText);
    const sections = about.cardSections(cardText);
    card = {
      did: modelLine(s, f.did), changed: modelLine(s, f.changed), decided: modelLine(s, f.decided), open: modelLine(s, sections.open),
      status: shapes.CARD_STATUSES.includes(sections.status) ? sections.status : null,
    };
  }
  const edits = readOr(() => editsLeftOf(s), [], 'edits');
  const doc = readOr(() => findings.readFindings(s.itemDir), null, 'findings');
  const all = (doc && doc.findings) || [];
  // every listed inside finding is a note, one whose text cannot be shown included: the mark fails closed on the count
  const listedNotes = all.filter((f) => f.inside && f.state === 'listed');
  const notes = listedNotes.map((f) => modelLine(s, f.text) ?? NO_TEXT);
  // the same notes as the event's about reads them: raw, for about.js to scrub and redact
  const noteTexts = listedNotes.map((f) => (typeof f.text === 'string' ? f.text : NO_TEXT));
  const filed = [...new Set(all.filter((f) => !f.inside && findings.isFiled(f.state)).map((f) => Number(f.state.slice('filed #'.length))))];
  // the medium route's one read (#7024): the checkpoint's file count and unread files, and the notes made tasks that their fix read found fixed
  let reviewRead = null;
  if (cp.route === 'medium' && Number.isInteger(cp.reviewFiles)) {
    const taskIds = new Set(((cp.reviewFix && cp.reviewFix.notes) || []).map((x) => x.id));
    // each note whose fix read left files unread (run-item's fixRead): its task, the files that read covered and those it left
    const fixLeft = ((cp.reviewFix && cp.reviewFix.notes) || []).filter((x) => Array.isArray(x.readLeft) && x.readLeft.length > 0)
      .map((x) => ({ n: x.n, of: x.readFiles, left: x.readLeft.map((p) => files.collapse(s.scrub(p), 200)) }));
    reviewRead = { of: cp.reviewFiles, left: Array.isArray(cp.reviewLeft) ? cp.reviewLeft.map((p) => files.collapse(s.scrub(p), 200)) : [], fixed: all.filter((f) => taskIds.has(f.id) && f.state === 'fixed').length, ...(fixLeft.length > 0 ? { fixLeft } : {}) };
  }
  const touched = cp.guardedTouched;
  const repoName = s.slug.split('/')[1];
  const readings = said ? { instruction: isYes(said.instruction), sensitive: isYes(said.sensitive) } : null;
  const allowedReasons = cp.allowed && Array.isArray(cp.allowed.reasons) ? cp.allowed.reasons : [];
  // guardedAllowed/screenAllowed feed markText's wording and must agree with question.markOf's own path check (pathCode).
  const listed = (v) => Array.isArray(v) && v.length > 0;
  const guardedAllowed = listed(cp.guardedTouched) && allowedReasons.includes('guarded-file');
  const screenAllowed = listed(cp.screenTouched) && allowedReasons.includes('screen-path');
  const guarded = Array.isArray(touched)
    ? { touched: touched.map((p) => files.collapse(s.scrub(p), 200)), allowed: allowedReasons.includes('guarded-file') }
    : { why: 'not recorded at Merge' };
  // a known change (the checkpoint's count, #6810, or a `change` he answered at Accept) wins; no history to read is unknown
  const changeCount = Number.isInteger(cp.changedAfterMerge) ? cp.changedAfterMerge : 0;
  const answeredChange = events.some((e) => e.kind === 'decided' && e.station === 'accept' && e.step === 'ask' && e.decision === 'change');
  let changedAfterMerge = false;
  if (changeCount > 0 || answeredChange) changedAfterMerge = true;
  else if (!events.some((e) => e.kind === 'planned')) changedAfterMerge = null;
  const found = unread ? failedMark() : markOfFailClosed({
    // a findings file that could not be read gives null, never 0: the mark fails closed on a note count nobody read
    accepting: true, heldReasons: [], notes: doc === null ? null : notes.length, readings,
    // a checkpoint written before this release has no guardedTouched/screenTouched key: that reads as not recorded
    // (fail closed), never as an empty list
    guardedTouched: cp.guardedTouched === undefined ? null : cp.guardedTouched,
    screenTouched: cp.screenTouched === undefined ? null : cp.screenTouched,
    allowedReasons, changedAfterMerge, deputyAnswered: cp.deputyAnswered != null,
  });
  // a decision recorded as needs-reading stands: a read that threw then and works now never turns the question into "usual: accept"
  const mark = cp.standIn && cp.standIn.why === 'needs-reading' && !found.needsReading ? failedMark() : found;
  const verdict = question.acceptVerdict(mark, repoName, cp.standIn || null);
  // answerRows keeps WORDS key order; the Accept comment prints accept, change, take-out: one call per word keeps the
  // block's rows in the printed order (AC6)
  const changedOnce = hasChangedOnce(cp);
  const offers = changedOnce ? ['accept', 'take-out'] : [...ACCEPT_OFFERS];
  const block = question.block({
    rule: changedOnce ? ACCEPT_RULE_CHANGED_ONCE : ACCEPT_RULE, rows: offers.flatMap((w) => question.answerRows([w], (x) => WORDS[x].accepting)), mark, ...verdict,
    noteMax: NOTE_MAX, markText: question.markText(mark, { guardedAllowed, screenAllowed }),
  });
  return {
    repoName, number: s.number, ask, host: s.github.host, slug: s.slug, pr: cp.pr, mergeCommit: cp.mergeCommit,
    // a read that threw is said so in the facts, never shown as an empty review or a route of no stations
    routeLine: failed.has('events') ? null : routeLine(events, route, { points }), plan, findingsUnread: failed.has('findings'), editsUnread: failed.has('edits'), yes, readings, card, edits, notes, filed, reviewRead, noteTexts, guarded, branch: holds.branchLinesOf(cp), mark, guardedAllowed, screenAllowed, block, offers, changedOnce,
  };
}

// ---- the stand-in's decision (#6813) ----

// The decision for a question the engine is about to ask, made once and written to the checkpoint (`standIn`, no event). Settings
// that cannot be read, a mark that cannot be read and a count that cannot be made each fail closed: the question is asked.
// There is no `await` between the count and the write, so one decision is never interleaved with another's.
function decideStandIn(s, cp, n) {
  // `s.standInRule` is a test-only seam (a test sets it to run another rule number); production never sets it
  const rule = s.standInRule || standInModule.RULE;
  let settings = { unreadable: true };
  let issue = null;
  try {
    const read = settingsModule.readSettings(s.github, s.slug);
    if (read && read.ok === true) {
      issue = read.issue;
      const on = read.values['clean-accepts'];
      settings = { on: on.on, rule: on.rule, limit: read.values['clean-accepts-limit'] };
    }
  } catch { settings = { unreadable: true }; }
  let needsReading = true;
  let markText = null;
  try {
    const { mark, block } = gather(s, cp, n);
    markText = block.markText;
    needsReading = !(mark && typeof mark === 'object' && typeof mark.needsReading === 'boolean') || mark.needsReading;
  } catch (e) {
    s.say(s.scrub(`the mark could not be read, so the question is asked: ${e && e.message ? e.message : String(e)}`));
    needsReading = true;
  }
  let used = 0;
  try { used = standInModule.usedToday({ dir: s.dir, slug: s.slug, number: s.number, now: s.ctx.now }); } catch (e) {
    s.say(s.scrub(`the day's count of the stand-in's answers could not be read, so the question is asked: ${e && e.message ? e.message : String(e)}`));
    settings = { unreadable: true };
  }
  const d = standInModule.decide({ settings, needsReading, used, rule });
  const notice = d.why === 'older-rule' ? noticeOnSettings(s, issue, d.handed, d.runs, rule) : null;
  const standIn = d.answer
    ? { by: 'clean-accepts', answer: true, rule: d.rule, day: standInModule.dayOf(files.isoOf(s.ctx.now)), count: d.count, ...(typeof markText === 'string' ? { markText } : {}) }
    : {
      by: 'clean-accepts', answer: false, why: d.why,
      ...(d.why === 'older-rule' ? { handed: d.handed, runs: d.runs } : {}),
      ...(d.why === 'over-limit' ? { limit: settings.limit } : {}),
    };
  put(s, { standIn });
  return { standIn, notice };
}

// "Clean accepts"' notice.
function noticeOnSettings(s, issue, handed, runs, rule) {
  const text = standInModule.noticeText({ repoName: s.slug.split('/')[1], handed, runs, rule });
  return settingsModule.settingsNotice(s, issue, { standIn: 'clean-accepts', text, handed, runs });
}

// A decision recorded as `older-rule` whose question was not moved yet (a kill between the put and the move): the notice is looked
// for again, so the item that resumes carries it when no event names it. The settings are read again for their issue.
function resumedNotice(s, standIn) {
  if (standIn.answer !== false || standIn.why !== 'older-rule') return null;
  let issue = null;
  try {
    const read = settingsModule.readSettings(s.github, s.slug);
    if (read && read.ok === true) issue = read.issue;
  } catch (e) {
    s.say(s.scrub(`the notice on the settings issue could not be looked for: ${e && e.message ? e.message : String(e)}`));
    return null;
  }
  return noticeOnSettings(s, issue, standIn.handed, standIn.runs, s.standInRule || standInModule.RULE);
}

// The stand-in's comment, composed from what `gather` gives: the question's fact lines without its answer rows, then the way to
// overrule. `markText` is the mark's line as the decision read it, kept so a resume shows what was decided on. It passes holds.quiet before its marker line and s.scrub, as every posted text does.
function standInComment(s, facts, n, markText) {
  const { head, tail } = factLines(facts);
  const lines = standInModule.answerText({
    repoName: facts.repoName, number: s.number, ask: n, pr: facts.pr, mergeCommit: facts.mergeCommit, markText: typeof markText === 'string' ? markText : facts.block.markText, facts: [...head, ...tail],
  }).split('\n');
  const marker = lines.pop();
  return s.scrub(`${holds.quiet(lines.join('\n'))}\n${marker}`);
}

// The stand-in answers: its comment posted (or found posted, under the engine's own login), then `carryVerdict` as the maintainer's
// accept is carried out, with the stand-in's own event. A pass on a decision already recorded never decides again.
function answerForMaintainer(s, cp, standIn) {
  const n = (cp.asked || 0) + 1;
  // the stand-in asks no question, so it records the edits it carries out itself, before its comment (#7019): a kill after the
  // put finds the record on the next pass and keeps it. A read that throws here is a fault of the setup before the record and the
  // comment: the next pass reads the edits again, and the decision already recorded is never decided again.
  let askedEdits = cp.askedEdits;
  if (!Array.isArray(askedEdits)) {
    try { askedEdits = editsLeftOf(s); } catch (e) {
      throw new SetupFault(`the edits left for you could not be read: ${e && e.message ? e.message : String(e)}`, ASK);
    }
    put(s, { askedEdits });
  }
  const marker = standInModule.markerLine(s.slug.split('/')[1], s.number, n);
  const isMine = pulls.engineMatcher(s.github, s.slug);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => isMine(c.login) && String(c.body).split(/\r?\n/).includes(marker));
  let id;
  let text;
  if (mine) { id = mine.id; text = mine.body; } else {
    try { text = standInComment(s, gather(s, cp, n), n, standIn.markText); } catch (e) {
      if (e instanceof SetupFault) throw e;
      throw new SetupFault(`the stand-in's comment could not be composed: ${e && e.message ? e.message : String(e)}`, ASK);
    }
    const posted = pulls.postComment(s.github, s.slug, s.number, text);
    if (!posted.ok) throw new SetupFault(`the stand-in's comment could not be posted: ${posted.detail}`, ASK);
    if (!Number.isInteger(posted.id)) throw new SetupFault('the stand-in\'s comment could not be posted: GitHub reported no comment id', ASK);
    id = posted.id;
  }
  // `newest: id`: the window the acceptance opens reads only the comments after the stand-in's own
  return carryVerdict(s, { ...cp, askedEdits }, {
    verdict: 'accept', byLabel: false, replied: () => {}, newest: id,
    patch: { asked: n, standIn: { ...standIn, comment: id } },
    event: standInModule.standInEvent(ASK, { rule: standIn.rule, count: standIn.count, comment: id, text }),
  });
}

// ---- ask ----

// With no decision on the checkpoint the stand-in decides first. One that answers goes to `answerForMaintainer`; otherwise the
// question is posted (or found posted), `accept:pending` put on, then one move. A post or label write that fails is a fault
// of the setup at `accept · ask`, before the move: the next pass finds the posted comment by its marker.
function askAccept(s, cp) {
  const n = (cp.asked || 0) + 1;
  const decided = cp.standIn ? { standIn: cp.standIn, notice: resumedNotice(s, cp.standIn) } : decideStandIn(s, cp, n);
  const { standIn, notice } = decided;
  if (standIn.answer === true) return answerForMaintainer(s, cp, standIn);
  const repoName = s.slug.split('/')[1];
  const facts = gather(s, { ...cp, standIn }, n);
  const text = s.scrub(questionText(facts));
  const marker = markerLine(repoName, s.number, n);
  const isMine = pulls.engineMatcher(s.github, s.slug);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => isMine(c.login) && String(c.body).split(/\r?\n/).includes(marker));
  // a question found posted is the one asked: its own text goes on the event, not one composed again (a restart since the
  // kill adds an event the route line would count)
  let id;
  let asked = text;
  if (mine) { id = mine.id; asked = mine.body; } else {
    // a question asked without the edits left for the maintainer would accept with none, and the edit would be lost unsaid: it is
    // not asked until they read (#7019), and the next pass reads them again
    if (facts.editsUnread) throw new SetupFault('the edits left for you could not be read, so the acceptance question is not asked yet', ASK);
    const posted = pulls.postComment(s.github, s.slug, s.number, text);
    if (!posted.ok) throw new SetupFault(`the acceptance question could not be posted: ${posted.detail}`, ASK);
    if (!Number.isInteger(posted.id)) throw new SetupFault('the acceptance question could not be posted: GitHub reported no comment id', ASK);
    id = posted.id;
  }
  const labelled = pulls.addLabel(s.github, s.slug, s.number, ACCEPT_PENDING);
  if (!labelled.ok) throw new SetupFault(`the label ${ACCEPT_PENDING} could not be put on: ${labelled.detail}`, ASK);
  // a question found posted records the edits its own body shows (leftForYouOf), so the record matches what was asked; a fresh
  // question records the edits gathered for it
  mv(s, { question: { id, kind: 'accept', offers: [...facts.offers], where: { station: ASK.station, step: ASK.step } }, asked: n, branchVisits: checkpoint.BRANCH_VISITS_ZERO, branchVisit: null, askedEdits: mine ? leftForYouOf(mine.body) : facts.edits },
    about.withAbout({ kind: 'held', ...ASK, reason: 'accept', behindVisits: checkpoint.branchVisitsOf(cp).behind, text: cutAtLine(asked, HELD_EVENT_MAX), question: facts.block, ...(notice ? { notice } : {}) },
      about.aboutOf(s, { notes: facts.noteTexts })));
  sayColumns(s, `${'accept'.padEnd(21)}asked on https://${s.github.host}/${s.slug}/issues/${s.number}`);
  return { end: 'merged', reason: null, text: s.scrub(`merged as ${sha7(cp.mergeCommit)} (pull request #${cp.pr}); acceptance is asked on the issue`) };
}

// ---- the verdict ----

const REPLY_ACCEPT = Object.freeze({
  accepted: (n) => `Accepted. #${n} is done.`,
  approvedLabel: (n) => `${ACCEPT_APPROVED} was put on by an account with admin rights: taken as /answer accept. #${n} is done.`,
  changesLabel: `${ACCEPT_CHANGES_REQUESTED} was put on by an account with admin rights: the item ends as it stands, with the follow-up record v6 filed.`,
  changedOnce: (takes) => `This item was changed once after its merge. A further change is a new item. ${takes}`,
  windowClosed: (until) => `Change and Take out were open until ${until.slice(0, 10)}. A further change is a new item.`,
  noteTooLong: (len, max) => `Your note is ${len.toLocaleString('en-US')} characters; a worker is handed at most ${max.toLocaleString('en-US')}. Put the detail in a comment of its own, which the worker is not handed, or on the issue's body, and answer again with a shorter note.`,
});
// How long Change and Take out stay open after an acceptance (#6810).
const OPEN_MS = 7 * 24 * 60 * 60 * 1000;
const ENDED = Object.freeze({ accept: 'accepted: the item is done', 'changes-requested': `ended as it stands: ${ACCEPT_CHANGES_REQUESTED}` });
// The result of a pass over an accepted item whose folder stays: a fresh object each call, as every result is.
const acceptedEnd = () => ({ end: 'accepted', reason: 'accept', text: ENDED.accept });

// v6's own verdict, from the issue's timeline, pure. For each of the two labels, the latest `labeled` row (the highest id) is
// who put on the label that is there now; it counts only when the label is on the issue now, the row is at or after
// `since` (the question's createdAt: a label left from an earlier cycle is no verdict on this question), and its actor is
// an admin (`admin(actor)`) and not the engine's own login. changes-requested wins, as v6's acceptanceOf ranks it. No
// question time, or a row with no time or actor, is no verdict (fail closed).
function verdictFromLabels({ events, labels, mine, since, admin }) {
  const from = typeof since === 'string' ? Date.parse(since) : NaN;
  if (Number.isNaN(from)) return null;
  const counts = (label) => {
    if (!labels.includes(label)) return false;
    const last = events.filter((e) => e && e.event === 'labeled' && e.label === label)
      .reduce((a, b) => (a === null || (b.id || 0) > (a.id || 0) ? b : a), null);
    if (!last || !last.actor || !last.actor.login || mine(last.actor.login)) return false;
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
function labelVerdict(github, slug, number, cp, all, mine) {
  const labels = issues.issueLabels(github, slug, number);
  if (!labels.includes(ACCEPT_APPROVED) && !labels.includes(ACCEPT_CHANGES_REQUESTED)) return { labels, verdict: null };
  const question = cp.question.id === null ? undefined : all.find((c) => c.id === cp.question.id);
  const verdict = verdictFromLabels({
    events: pulls.issueEvents(github, slug, number), labels, mine, since: question ? question.createdAt : null,
    admin: (actor) => whoseWord(github, slug, actor) === 'admin',
  });
  return { labels, verdict };
}

// The edits an accept left, kept on this machine past the item's folder (#7019): edits-left.jsonl in the engine's folder, one
// line { repo, item, edits, at } per item whose window closed with edits left, appended (files.appendLine). The words are the
// checkpoint's editLeft.edits, as the question showed them. `engine status` reads the newest line of an item once its folder is gone.
function editsLeftFile(dir) {
  return path.join(dir, 'edits-left.jsonl');
}
function keepEditsLeft(s) {
  const cp = checkpoint.readCheckpoint(s.itemDir);
  const edits = cp && cp.editLeft && Array.isArray(cp.editLeft.edits) ? cp.editLeft.edits : [];
  if (edits.length === 0) return;
  files.appendLine(editsLeftFile(s.dir), JSON.stringify({ repo: s.slug, item: s.number, edits, at: new Date(s.now()).toISOString() }));
}
// Every item's newest kept edits, keyed `{repo}#{item}` (an item with none kept has no key). The file is append-only, so the last
// line written for an item is its newest: a later line wins, in file order, whatever its `at` says. A line that does not parse, or
// is not of that shape, is skipped. No file, or a directory in its place, is none kept; a link or any other failed read throws (its
// code says which). `engine status` reads it once per run.
function keptEditsByItem(dir) {
  const kept = new Map();
  const type = files.refuseLink(editsLeftFile(dir));
  if (type === 'missing' || type === 'directory') return kept;
  const text = files.readText(editsLeftFile(dir));
  for (const line of (text || '').split(/\r?\n/)) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o && typeof o.repo === 'string' && Number.isInteger(o.item) && Array.isArray(o.edits) && o.edits.length > 0 && o.edits.every((e) => typeof e === 'string')) kept.set(`${o.repo}#${o.item}`, o.edits);
  }
  return kept;
}
// The newest kept edits of one item ([] when none), as keptEditsByItem reads them.
function keptEditsLeft(dir, repo, item) {
  return keptEditsByItem(dir).get(`${repo}#${item}`) || [];
}

// The item's end at Accept: its waits ended and its folder removed. Reached by a changes-requested verdict and by the closing
// pass of an accept's window (#6810); a pass that finds a changes-requested verdict recorded (a kill after the move) does only this: no event, no reply.
function finish(s, verdict) {
  const text = ENDED[verdict];
  endWaits(s, 'setup', 'item');
  const kept = workspace.keepBuildStreams({ dir: s.dir, itemDir: s.itemDir, slug: s.slug, number: s.number });
  if (kept.failed) s.say(`the Build streams could not be kept (${s.sayScrub(kept.failed)}); the item's folder is removed all the same`);
  try { keepEditsLeft(s); } catch (err) { s.say(`the edits left for you could not be kept (${s.sayScrub(files.faultText(err))}); the item's folder is removed all the same`); }
  workspace.remove(s.itemDir);
  sayColumns(s, `${'accept'.padEnd(21)}${text}`);
  return { end: 'accepted', reason: verdict, text };
}

// A verdict carried out. In order: a red take-out's revert pull request closed and its branch deleted (either verdict), the
// label writes (accept only: accept:approved unless an admin's label is the verdict, then accept:pending off), the reply,
// then one move. A failed write is a fault of the setup at `accept · ask` before the move: no reply, the question kept and
// `lastAnswer` where it was, so the next pass carries the same verdict again (each write is safe to repeat, the reply is
// found by its marker).
// An accept opens the window instead of ending the item: one move records `verdict` and `afterAccept` (until, offers),
// then only the working copy is removed, the checkpoint stays. `lastAnswer` is past everything this read saw, so a later
// window pass reads nothing from before the acceptance. `newest` is the newest comment id of the read.
// `patch` is a caller's own checkpoint keys, laid under the move's (it never overrides them); `event` replaces the usual decided
// event as the base the window's `openUntil`/`openTo` are added to (the stand-in's, which has no question to read an answer from).
// An accept carries out the edits the question showed (`askedEdits`, #7019), never a fresh read, so nothing new can fail here; an
// item asked by an older engine has none. With an edit left, `replied(true)` is quiet (no "done" reply: the edit-left reply is
// the steps' own), the move records `editLeft` with no step, and after it the four steps run (editLeftSteps). Every accept's
// event carries `editsLeft`, 0 included.
function carryVerdict(s, cp, { verdict, byLabel, replied, lastAnswer, newest, pick = {}, patch = {}, event = null }) {
  const edits = verdict === 'accept' && Array.isArray(cp.askedEdits) ? cp.askedEdits : [];
  // either verdict leaves no pull request of its own open: the folder holds its only record
  closeRevert(s, cp);
  if (verdict === 'accept') {
    if (!byLabel) {
      const on = pulls.addLabel(s.github, s.slug, s.number, ACCEPT_APPROVED);
      if (!on.ok) throw new SetupFault(`the label ${ACCEPT_APPROVED} could not be put on: ${on.detail}`, ASK);
    }
    const off = pulls.removeLabel(s.github, s.slug, s.number, ACCEPT_PENDING);
    if (!off.ok) throw new SetupFault(`the label ${ACCEPT_PENDING} could not be taken off: ${off.detail}`, ASK);
  }
  replied(edits.length > 0);
  if (verdict === 'accept') {
    const offers = hasChangedOnce(cp) ? ['take-out'] : ['change', 'take-out'];
    const until = new Date(s.now() + OPEN_MS).toISOString();
    // `cp.question` is null when the stand-in answers (it asks no question); `past || null` stores null for 0, no answer read yet
    const past = Math.max(cp.lastAnswer || 0, cp.question && Number.isInteger(cp.question.id) ? cp.question.id : 0, lastAnswer || 0, newest || 0);
    const editLeft = edits.length > 0 ? { editLeft: { edits: [...edits], step: null } } : {};
    mv(s, { ...patch, question: null, verdict, afterAccept: { until, offers }, takeOut: null, lastAnswer: past || null, ...editLeft }, { ...(event || decidedEvent(ASK, verdict, pick)), editsLeft: edits.length, openUntil: until, openTo: offers });
    workspace.removeCopy(s.itemDir);
    sayColumns(s, `${'accept'.padEnd(21)}${ENDED.accept}`);
    return edits.length > 0 ? editLeftSteps(s) : acceptedEnd();
  }
  const { lastAnswer: _own, ...patchKept } = patch; // this branch's `lastAnswer` is its own: a caller's never moves it
  mv(s, { ...patchKept, question: null, verdict, ...(lastAnswer ? { lastAnswer } : {}), takeOut: null }, event || decidedEvent(ASK, verdict, pick));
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
async function carryChange(s, cp, { id, self, note, tripBack, materialOf, replied, refuse, offers, inWindow, pick }) {
  const run = workspace.runOf(cp.branch);
  if (!Number.isInteger(run)) throw new SetupFault(`the item's branch names no run: ${files.collapse(String(cp.branch), 100)}`, ASK);
  const takes = takesLine(offers);
  if (!buildGrantOf(s).on) {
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
  if (inWindow) {
    const approved = pulls.removeLabel(s.github, s.slug, s.number, ACCEPT_APPROVED);
    if (!approved.ok) throw new SetupFault(`the label ${ACCEPT_APPROVED} could not be taken off: ${approved.detail}`, ASK);
    // the claim and the reopen stand, so the issue is the engine's while its edit-left goes (#7019)
    if (cp.editLeft) dropEditLeft(s);
  }
  closeRevert(s, cp);
  if (await stopped(s.signal)) return interruptedEnd(s);
  const baseRef = s.github.defaultBranch(s.slug);
  const made = workspace.create({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run: run + 1, baseRef });
  if (made.leftover) s.say(`${made.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  const startTree = workspace.headTree({ exec: s.exec, github: s.github, workDir: made.workDir });
  replied();
  // `question` stays until the decided event below clears it
  const out = await tripBack(s, cp, {
    reason: 'change', where: ASK, tryNo: 1, startTree, added: [], resetTrips: true,
    material: () => ({ ...materialOf(s, cp), note }),
    patch: {
      branch: made.branch, base: made.base, commit: made.base, pushed: false, pr: null, ciOnMain: null, allowed: null, mergeCommit: null, guardedTouched: null, screenTouched: null, squashedByEngine: null,
      lastAnswer: id, takeOut: null, pickup: pick, changedAfterMerge: (cp.changedAfterMerge || 0) + 1,
      // the stand-in's decision was for the item as merged; a rebuilt item reads its mark again (#6813)
      standIn: null,
      // the rebuilt item's question records its own edits (#7019)
      askedEdits: null,
      // in the window `question` is null: a stand-in is the marker drive reads to write the lost `decided` after a kill (answers.finishDecided)
      ...(inWindow ? { verdict: null, afterAccept: null, editLeft: null, question: { id: self, kind: 'accept', offers, where: { station: ASK.station, step: ASK.step } } } : {}),
    },
  });
  mv(s, { question: null, pickup: null }, decidedEvent(ASK, 'change', { ...pick, ...behindOf(s) }));
  return out;
}

// ---- the edit left for the maintainer, after the accept (#7019) ----

// The engine's own `edit-left` off and `editLeft` cleared: a window change or take-out after an edit-left accept. A 404 is off.
function dropEditLeft(s) {
  const off = pulls.removeLabel(s.github, s.slug, s.number, EDIT_LEFT);
  if (!off.ok) throw new SetupFault(`the label ${EDIT_LEFT} could not be taken off: ${off.detail}`, ASK);
  put(s, { editLeft: null });
}

// After an accept that left an edit, from the step after the one recorded: `edit-left` on, the issue opened again, the claim
// released, the reply. Each step is recorded before the next starts, so a restart goes on from the step it reached; a failed
// write is a fault of the setup at `accept · ask` before its record, and nothing after it runs.
async function editLeftSteps(s) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  let cp = checkpoint.readCheckpoint(s.itemDir);
  const done = (step) => cp.editLeft.step !== null && checkpoint.EDIT_LEFT_STEPS.indexOf(cp.editLeft.step) >= checkpoint.EDIT_LEFT_STEPS.indexOf(step);
  const record = (step) => { put(s, { editLeft: { ...cp.editLeft, step } }); cp = checkpoint.readCheckpoint(s.itemDir); };
  if (!done('labelled')) {
    const on = pulls.addLabel(s.github, s.slug, s.number, EDIT_LEFT);
    if (!on.ok) throw new SetupFault(`the label ${EDIT_LEFT} could not be put on: ${on.detail}`, ASK);
    record('labelled');
  }
  if (!done('reopened')) {
    // opened again only when the merge closed it: the latest closed event is the engine's own, or carries the merge commit (a hand
    // merge); an issue the maintainer closed by hand between passes stays closed, and the release and the reply still run
    const isMine = pulls.engineMatcher(s.github, s.slug);
    const last = pulls.lastClosed(pulls.issueEvents(s.github, s.slug, s.number));
    const byMerge = last !== null && ((last.actor !== null && isMine(last.actor.login)) || (Boolean(cp.mergeCommit) && last.commitId === cp.mergeCommit));
    // The engine's pull request closed the issue at its merge (merge.js, "Closes #N."). That line stays: "Parts of an order" reads
    // "merged" from a pull request GitHub lists as closing the issue, and the hub and v6 read the close; so the issue is opened again here.
    const opened = byMerge ? pulls.reopenIssue(s.github, s.slug, s.number) : { ok: true };
    if (!opened.ok) throw new SetupFault(`the issue could not be opened again: ${opened.detail}`, ASK);
    if (!byMerge) s.say('the issue was not closed by the merge, so it is not opened again');
    record('reopened');
  }
  if (!done('released')) {
    const released = claim.releaseClaim({ github: s.github, slug: s.slug, number: s.number, runId: s.ctx.runId, reason: 'edit-left', now: s.ctx.now, host: s.machine, machine: s.machineId });
    if (!released.ok) throw new SetupFault(`the claim could not be released: ${released.detail}`, ASK);
    if (released.labelFailed) s.say(s.scrub(`the claim is released; ${released.labelFailed}`));
    record('released');
  }
  if (!done('replied')) {
    replier(s, pulls.comments(s.github, s.slug, s.number), engineOf(s.github, s.slug), ASK)(`q${cp.asked || 0}-accept-edit-left`, REPLY.editsLeft(cp.editLeft.edits.length));
    record('replied');
  }
  sayColumns(s, `${'accept'.padEnd(21)}${counted(cp.editLeft.edits.length, 'edit')} left for you, labelled ${EDIT_LEFT}`);
  return acceptedEnd();
}

// ---- wait ----

// A comment that is an `/answer change` to a question that does not offer it. Used only after readComment read the comment
// as unusable, so the author and edit checks have passed.
const changeNotOffered = (c, offers) => !offers.includes('change') && answerHead(c.body)?.word === 'change';

// What each comment of a batch is, by the waiting pass's rules: a reply to every /answer that cannot be carried out, the
// answers it can carry out collected oldest first (the newest is carried out), `seen` the newest comment id the loop got
// to the end of (replied to, or no /answer at all). `offers` is what the question, or the window, takes.
function readAnswers(s, cp, batch, offers, reply, only = null) {
  let seen = null;
  let newestWord = null; // `only`: an answer newer than the carried one, of another word, is carried out as today, so nothing is
  const found = [];
  for (const c of batch) {
    const parsed = readComment(s.github, s.slug, c, offers);
    // a failing base (#7000): only the words of `only` are read, no reply goes to any other comment and none is passed
    if (only) { if (parsed.kind === 'answer') { newestWord = parsed.word; if (only.includes(parsed.word)) found.push({ c, parsed }); } continue; }
    if (parsed.kind === 'not-admin' || parsed.kind === 'unreadable') reply(`c${c.id}`, REPLY.notAdmin);
    else if (parsed.kind === 'edited') reply(`c${c.id}`, REPLY.edited(takesLine(offers)));
    else if (parsed.kind === 'unusable' && Number.isInteger(parsed.length)) reply(`c${c.id}`, REPLY_ACCEPT.noteTooLong(parsed.length, NOTE_MAX));
    // the pass's own `cp` is current here: nothing writes `changedAfterMerge` between the pass's read and this gate
    else if (parsed.kind === 'unusable' && changeNotOffered(c, offers) && hasChangedOnce(cp)) reply(`c${c.id}`, REPLY_ACCEPT.changedOnce(takesLine(offers)));
    else if (parsed.kind === 'unusable') reply(`c${c.id}`, REPLY.unusable(files.collapse(parsed.why, 200), takesLine(offers)));
    else if (parsed.kind === 'answer') { found.push({ c, parsed }); continue; }
    seen = c.id;
  }
  if (only && !only.includes(newestWord)) found.length = 0;
  return { found, seen };
}

// The newest answer of a read carried out (`found`, oldest first, never empty), at the question or in the window. In the window
// a take-out takes `accept:approved` off first (the label is gone before the take-out is recorded or asked about once more).
async function carryAnswer(s, cp, { found, all, mine, reply, batch, newest, offers, tripBack, materialOf, inWindow }) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  // the newest answer, unless a kill cut off one already being carried out: that one keeps its reply and is carried out again
  const again = interruptedCarry(s, all, mine, found.map((f) => f.c), inWindow ? [] : [REPLY_ACCEPT.accepted(s.number)]);
  const at = again ? found.findIndex((f) => f.c === again) : found.length - 1;
  const { c, parsed } = found[at];
  // its one reply is the end's closing comment
  const { superseded, already } = otherReplies(reply, found, at);
  // a take-out answers the question on both of its paths: the revert cut, or the question asked once more, whose id is
  // past every answer of this read, so none of them is read again
  if (parsed.word === 'take-out') {
    if (inWindow) {
      const off = pulls.removeLabel(s.github, s.slug, s.number, ACCEPT_APPROVED);
      if (!off.ok) throw new SetupFault(`the label ${ACCEPT_APPROVED} could not be taken off: ${off.detail}`, ASK);
      if (cp.editLeft) {
        // after an edit-left accept the issue is open and unclaimed already, so take-out.js's order (`ready` off while the issue
        // is closed) cannot hold. The claim comes first, as a change's does, then `edit-left` off: the issue is never open with
        // `ready` and neither a claim nor `edit-left` (the door's wait). `ready` stays on, so a revert that cannot be cut asks
        // once more with the issue claimed and `ready` kept; the take-out's own steps take `ready` off at `merged` and release the
        // claim at its end, as for any take-out.
        const claimed = (s.deps.claimIssue || claim.claimIssue)({ github: s.github, slug: s.slug, number: s.number, host: s.machine, machine: s.machineId, runId: s.ctx.runId, now: s.ctx.now });
        if (!claimed.ok) throw new SetupFault(`the claim could not be written: ${claimed.detail}`, ASK);
        if (claimed.labelFailed) s.say(s.scrub(`the claim stands; ${claimed.labelFailed}`));
        dropEditLeft(s);
        return cutRevert(s, checkpoint.readCheckpoint(s.itemDir), { answer: c.id, answeredAt: pickupOf(c).answeredAt, note: parsed.note, others: () => { superseded(); already(); } });
      }
    }
    return cutRevert(s, cp, { answer: c.id, answeredAt: pickupOf(c).answeredAt, note: parsed.note, others: () => { superseded(); already(); } });
  }
  const replied = (quiet = false) => {
    if (!quiet) reply(`c${c.id}`, parsed.word === 'accept' ? REPLY_ACCEPT.accepted(s.number) : REPLY.carried(parsed.word));
    superseded();
    already();
  };
  // past the newest comment of the read, for replied(): the other answers in it were replied to by it
  const id = batch[batch.length - 1].id;
  if (parsed.word === 'change') {
    // a refusal leaves the question open: the newer answers are not replied to, and lastAnswer at this one reads them
    // next; an interrupted carry's refusal takes its own key, beside the carried reply already under `c{id}`
    const refuse = (text) => { reply(refusalKey(c, again), text); superseded(); };
    // the checkpoint as it is on disk, not the copy this pass was handed by its caller: the change's run number, visit
    // count and any take-out record all come from it, and the trip back rewrites the item from it
    return carryChange(s, checkpoint.readCheckpoint(s.itemDir), { id, self: c.id, note: parsed.note, tripBack, materialOf, replied, refuse, offers, inWindow, pick: pickupOf(c) });
  }
  return carryVerdict(s, cp, { verdict: 'accept', byLabel: false, replied, lastAnswer: id, newest, pick: pickupOf(c) });
}

// A pass over an item whose question is asked. In order: the comments after the last one read (as answers.carry reads a
// held item's: a reply to each /answer that cannot be carried out, the newest usable answer of the read carried out, each
// older one told a later answer replaced it, and any answer after one a kill cut off told it was answered, or read on the
// next pass when that one's re-run is refused), then v6's
// verdict labels, and only then `accept:pending` put back when it was taken off by hand:
// an admin who swapped it for a verdict label is read first, so the put-back never sets it beside a verdict. Nothing else
// is written; no clock is read and nothing accepts by silence.
async function waitingPass(s, cp, { tripBack, materialOf, only = null } = {}) {
  const mine = engineOf(s.github, s.slug);
  const all = pulls.comments(s.github, s.slug, s.number);
  const batch = answerBatch(all, cp, mine);
  const reply = replier(s, all, mine, ASK);
  const newest = Math.max(0, ...all.map((c) => c.id));
  const { offers } = cp.question;
  const { found, seen } = readAnswers(s, cp, batch, offers, reply, only);
  if (found.length > 0) {
    // the words left unread stay unread: this read ends at the newest answer it carries out
    const upTo = only ? found[found.length - 1].c.id : null;
    return carryAnswer(s, cp, { found, all, mine, reply, batch: only ? batch.filter((c) => c.id <= upTo) : batch, newest: only ? upTo : newest, offers, tripBack, materialOf, inWindow: false });
  }
  if (only) {
    // no label verdict, no label put back, nothing posted: the waiting words are read once a base passes
    if (!s.deps.quietWaits) s.say(`held (accept): ${WAITING}`);
    return { end: 'held', reason: 'accept', text: WAITING, before: true };
  }
  if (seen !== null) put(s, { lastAnswer: seen });
  const { labels, verdict } = labelVerdict(s.github, s.slug, s.number, cp, all, mine);
  if (verdict !== null) {
    if (await stopped(s.signal)) return interruptedEnd(s);
    const [key, text] = verdict === 'accept' ? ['approved', REPLY_ACCEPT.approvedLabel(s.number)] : ['changes-requested', REPLY_ACCEPT.changesLabel];
    return carryVerdict(s, cp, { verdict, byLabel: true, newest, replied: (quiet = false) => { if (!quiet) reply(`q${cp.question.id === null ? 0 : cp.question.id}-${key}`, text); } });
  }
  if (!labels.includes(ACCEPT_PENDING)) {
    const labelled = pulls.addLabel(s.github, s.slug, s.number, ACCEPT_PENDING);
    if (!labelled.ok) throw new SetupFault(`the label ${ACCEPT_PENDING} could not be put back: ${labelled.detail}`, ASK);
  }
  if (!s.deps.quietWaits) s.say(`held (accept): ${WAITING}`); // the engine's minute retries say it once
  return { end: 'held', reason: 'accept', text: WAITING, before: true };
}

// ---- the station ----

// The window after an acceptance (checkpoint `verdict: 'accept'` with `afterAccept`): Change and Take out, as the window
// offers them, read from an admin's comments on the issue. Only the working copy is removed here; the checkpoint stays.
// The comments past `lastAnswer` that are not the engine's are the read: the window has no question, so answerBatch is
// not used. One read of the comments, no other GitHub read.
function windowRead(s, cp) {
  const mine = engineOf(s.github, s.slug);
  const all = pulls.comments(s.github, s.slug, s.number);
  const batch = all.filter((c) => c.id > (cp.lastAnswer || 0) && !mine(c.login));
  return { mine, all, batch, reply: replier(s, all, mine, ASK), newest: Math.max(0, ...all.map((c) => c.id)), offers: cp.afterAccept.offers };
}

async function windowPass(s, cp, { tripBack, materialOf } = {}) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  workspace.removeCopy(s.itemDir);
  const { mine, all, batch, reply, newest, offers } = windowRead(s, cp);
  const { found, seen } = readAnswers(s, cp, batch, offers, reply);
  if (found.length > 0) return carryAnswer(s, cp, { found, all, mine, reply, batch, newest, offers, tripBack, materialOf, inWindow: true });
  if (seen !== null) put(s, { lastAnswer: seen });
  return acceptedEnd();
}

// The pass at or after `until`: the /answer comments created strictly before it are read as a window pass reads them; every
// later one, whoever wrote it and whatever its word, gets one reply that the window is closed and is never carried out.
// With no on-time answer carried out, `lastAnswer` moves past everything read and the item ends: its folder is removed.
async function closingPass(s, cp, { tripBack, materialOf } = {}) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  workspace.removeCopy(s.itemDir);
  const { mine, all, batch, reply, newest, offers } = windowRead(s, cp);
  const until = cp.afterAccept.until;
  // late = an /answer comment (plain comments are no answer and get no reply) not provably created before `until`: a
  // missing or unparseable createdAt reads as late, so an answer whose time cannot be shown on time is never carried out
  const isLate = (c) => parseAnswer(c.body, []).kind !== 'none' && !(Date.parse(c.createdAt) < Date.parse(until));
  for (const c of batch.filter(isLate)) reply(`c${c.id}`, REPLY_ACCEPT.windowClosed(until));
  const onTime = batch.filter((c) => !isLate(c));
  const { found } = readAnswers(s, cp, onTime, offers, reply);
  if (found.length > 0) return carryAnswer(s, cp, { found, all, mine, reply, batch: onTime, newest, offers, tripBack, materialOf, inWindow: true });
  if (batch.length > 0) put(s, { lastAnswer: batch[batch.length - 1].id });
  return finish(s, 'accept');
}

// The third argument, { tripBack, materialOf } (run-item's, handed on by runMerge), is for the answers.
// -> null to go on, else the run's result.
async function runAccept(s, cp, opts = {}) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  // a take-out under way goes on from its recorded step; a red one is a question, read as any other, once its revert pull
  // request is read: one merged by hand since goes on from `merged` (take-out.js, redRevertMerged), before any answer
  if (cp.takeOut && cp.takeOut.step === 'red' && redRevertMerged(s, cp)) return null;
  if (cp.takeOut && cp.takeOut.step !== 'red') return takeOutStep(s, cp);
  // takeOut and question come before verdict: a window take-out, or its red revert's question, runs while an accept's
  // verdict may still be on the checkpoint, and reading the verdict first would finish the item under it
  if (cp.question) return waitingPass(s, cp, opts);
  // an accept that left an edit finishes its steps before the window is read (#7019)
  if (cp.verdict === 'accept' && cp.editLeft && cp.editLeft.step !== 'replied') return editLeftSteps(s);
  if (cp.verdict === 'accept' && cp.afterAccept) {
    return s.now() < Date.parse(cp.afterAccept.until) ? windowPass(s, cp, opts) : closingPass(s, cp, opts);
  }
  if (cp.verdict) return finish(s, cp.verdict);
  return askAccept(s, cp);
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
  pendingAccepts, ageText, ACCEPT_OFFERS, AGAIN_OFFERS, USAGE_WIDTH, REPLY_ACCEPT, OPEN_MS, markerLine, againText, askAgain, itemEvents, routeLine, planLines, cardFields, questionText, gather, LEFT_FOR_YOU, EDIT_ON_GITHUB, collectEdits, leftForYouLines, leftForYouOf, editsLeftOf, keptEditsByItem, keptEditsLeft, standInComment, ACCEPT_RULE, verdictFromLabels, labelVerdict, askAccept, takeOutStep, runAccept, carryVerdict,
};
