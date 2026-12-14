'use strict';
// The answer words a held item's question takes, and what one comment means (#6386).
// A comment is an answer word, an unusable answer, or nothing; whose word counts is the
// commenter's repository permission, read through pulls.permissionOf (never a direct call).
const pulls = require('./pulls');
const { permissionOf, lastClosed } = pulls;
const { loadProcess } = require('./shapes');
const { issueLabelState, noticeNotCounted, unreadableError } = require('./admin-labels');
const { LABELS } = require('../issues/record-vocabulary');

const freezeAll = (table) => {
  for (const row of Object.values(table)) Object.freeze(row);
  return Object.freeze(table);
};

// One table; every reader below looks words up here. A word's usage ends in `<note>` when it takes a note.
const WORDS = freezeAll({
  'run-again': { // no note; the effect names the step it runs again (#6809): Test or CI
    usage: '/answer run-again',
    test: 'runs Test again on the branch brought up to date with main: no worker, no trip. If it fails again, this question comes back',
    ci: 'closes the pull request and opens a new one from the branch brought up to date with main, whose CI run is read: no worker, no trip. If it fails again, this question comes back',
  },
  merge: {
    usage: '/answer merge',
    withPr: 'merge it. If main has moved since CI ran, the branch is brought up to date and CI runs once more first.',
  },
  change: {
    usage: '/answer change <note>',
    withPr: 'close the pull request; back to Build with your note, then Test, Review and Merge again',
    withoutPr: 'back to Build with your note, then Test, Review and Merge again',
    plan: 'back to Plan: the planner runs again with your note, then Build, Test, Review and Merge', // a hold at plan · write (#7021)
    accepting: 'the issue is opened again; back to Build with your note, on a fresh branch from main;\na second pull request follows',
    again: 'have a build undo it, with your note',
  },
  stop: {
    usage: '/answer stop',
    withPr: 'close the pull request and remove `ready`: the item returns to Shape. The branch is kept.',
    withoutPr: 'remove `ready`: the item returns to Shape. A branch the engine pushed is kept.', // a hold at Build may come before any push
  },
  accept: {
    usage: '/answer accept',
    accepting: 'the item is done',
    again: 'leave it in',
  },
  'take-out': {
    usage: '/answer take-out <note>',
    accepting: 'the engine reverts the merge through a pull request, opens the issue again,\nremoves `ready`, and the item returns to Shape',
  },
});
// The step a run-again runs again, from the station its hold was raised at: one key for the question's text (holds.js
// effectFor) and the carry (carryRunAgain), so the two never part.
const runAgainStep = (station) => (station === 'test' ? 'test' : 'ci');

const implement = loadProcess().stations.build.find((s) => s.step === 'implement');
const NOTE_MAX = implement.material.note;

const collapseWs = (s) => s.replace(/\s+/g, ' ').trim();
// Every description text a question prints beside an answer (each string field of a row but `usage`), whole and line by line,
// derived from WORDS so a text added later is covered. Each is held as written and as the rendered issue page shows it: the
// question is plain markdown, so a text copied from the page has lost its backticks (`ready` reads as ready).
const DESCRIPTIONS = new Set(Object.values(WORDS).flatMap((row) => Object.entries(row)
  .filter(([field, text]) => field !== 'usage' && typeof text === 'string')
  .flatMap(([, text]) => [text, ...text.split('\n')].flatMap((t) => [t, t.replace(/`/g, '')]).map(collapseWs))));

const takesNote = (word) => WORDS[word].usage.includes('<note>');
const isWord = (word) => Object.prototype.hasOwnProperty.call(WORDS, word);

// The `/answer` first line of a comment -> { lines, rest, word } (word '' when none follows), or null when it is no answer.
// The one reading of the grammar: parseAnswer and accept.js's window both go through it.
function answerHead(body) {
  const lines = String(body ?? '').split(/\r?\n/);
  const first = lines[0].replace(/^\s+/, ''); // \s includes U+FEFF: a BOM is not text the maintainer typed
  const m = /^\/answer(?:\s+(.*))?$/.exec(first);
  if (!m) return null;
  const rest = (m[1] ?? '').trim();
  return { lines, rest, word: rest.split(/\s+/)[0] };
}

function parseAnswer(body, offers) {
  const head = answerHead(body);
  if (!head) return { kind: 'none' };
  const { lines, rest, word } = head;
  if (!word) return { kind: 'unusable', why: '/answer needs a word' };
  // the reply never repeats what the comment says: an @word there would notify an account and name it in the engine's text
  if (!isWord(word)) return { kind: 'unusable', why: 'the word after /answer is not an answer word' };
  if (!offers.includes(word)) return { kind: 'unusable', why: `this question does not take ${word}` };
  const afterWord = rest.slice(word.length);
  if (!takesNote(word)) {
    if (afterWord.trim() !== '') { // later lines are discussion, not part of the answer
      return { kind: 'unusable', why: `\`${word}\` takes no note` };
    }
    return { kind: 'answer', word, note: '' };
  }
  const note = [afterWord, ...lines.slice(1)].join('\n').trim();
  if (note === '') return { kind: 'unusable', why: `${word} needs a note` };
  // A line copied from the question carries the engine's own words, not the maintainer's: with the `<note>` placeholder
  // taken off, a note that is only one of those description texts is no note.
  const own = collapseWs(note).replace(/^<note>/, '').trim();
  if (own === '' || DESCRIPTIONS.has(own)) return { kind: 'unusable', why: `${word} needs a note` };
  if (note.length > NOTE_MAX) {
    return { kind: 'unusable', why: `the note is ${note.length} characters; the limit is ${NOTE_MAX}`, length: note.length };
  }
  return { kind: 'answer', word, note };
}

function takesLine(offers) {
  const usages = [...new Set(offers)].filter(isWord).map((w) => WORDS[w].usage); // in the offers' order, each once, words only
  return `This question takes: ${usages.join(', ')}.`;
}

function whoseWord(github, slug, who) { // who is null for a deleted account
  if (!who || who.type !== 'User' || !who.login) return 'not-admin';
  const permission = permissionOf(github, slug, who.login);
  if (permission === 'admin') return 'admin';
  return permission === null ? 'unreadable' : 'not-admin';
}

// ---- carrying answers out ----
//
// A held item's question is read on every pass (`carry`): hand actions on the pull request and the issue first, then the
// comments after max(lastAnswer, question.id). The engine's own comments are never read, nor its own close or merge.
// The whole read is scanned before anything is carried out: of its answers, the newest is carried out (a person's most
// recent word on the question), and each older one is replied to as superseded. The one exception is an answer a kill
// cut off after its reply (interruptedCarry): it is carried out again, and the answers posted after it are told the
// question was already answered; when that re-run is refused instead, the question stays open and they are read next.
//
// Reply once. Every reply ends in a marker naming what it answers (a comment id, a hand action); a reply whose marker the
// engine's own comments already hold is not posted again. The "Carried out" reply is posted once the answer's work can no
// longer end in a fault of the setup (the branch's head checked, the pull request closed, the push made) and
// before the move it reports: a fault leaves no false reply, and a kill between the reply and the move repeats the move,
// never the reply. The move advances `lastAnswer` (or ends the hold), so an answer carried out is never read again.
//
// The move of each word leaves a checkpoint that goes on by itself after a kill, and a kill between two moves loses no event:
//   stop    one move: `decided`, `ending` {reason: stop, commented: false, eventDue: true}, the hold cleared; then end.js's
//           endWithoutMerge, whose first move writes `stopped` at the question's step, clears the question and drops
//           `eventDue` (drive repeats an ending, and a repeat that still finds `eventDue` writes that event).
//   change  the trip back first (its move clears the hold and carries `lastAnswer`), then the `decided` event, which clears
//           `question` (a pass that finds `question` with no hold and no ending writes that `decided`: finishDecided).
//   merge   one move: `decided`, `allowed` (the held reasons, and the part hashes the question was asked about), and
//           `last` merge · facts (main has not moved: the next pass lands) or a passed
//           review · read with the branch brought up to date (main moved: the next pass opens a new pull request; the same
//           move records `base`, the merge's second parent, which `refs/engine/base` already names: step-start's
//           `bringUpToDate`, shared with the red-base Test, #6614); a
//           conflict is the decided move, then Merge's conflict trip (facts finishes it after a kill: its pull request is
//           closed). When main moved, the branch's head on GitHub must be the commit that was checked, or `updating`: the
//           commit the engine recorded just before it pushed it (a kill after that push). Any other head is someone else's
//           push and is never merged: before anything is closed, the answer is used up with one reply saying why
//           (`lastAnswer` moves past it) and the hold stays open for another answer.
//
// A paused engine carries out no answer (spec: "A paused engine carries out no answer"): the step machine asks the pause
// gate (engine.js beforeStep, pause.js) before it carries anything out, and handAction, carry and lateAnswers also read
// nothing while `s.ctx.paused` is true (a caller's own seam; the pause gate sets nothing on ctx).
// item-state loads holds, which loads this file: the modules that load item-state are required when first called.
const lazy = () => ({
  checkpoint: require('./checkpoint'), shapes: require('./shapes'), files: require('./files'),
  merge: require('./merge'), end: require('./end'), workspace: require('./workspace'),
  state: require('./item-state'), start: require('./step-start'), deputy: require('./deputy'),
});

const REPLY = Object.freeze({
  carried: (word) => `Carried out: /answer ${word}.`,
  editsLeft: (n) => `Carried out: /answer accept. ${n === 1 ? 'One edit is' : `${n} edits are`} left for you; this issue stays open until you close it.`,
  notAdmin: 'Only an account with admin rights on this repository can answer; this /answer was not carried out.',
  unusable: (why, takes) => `That answer cannot be used: ${why}. ${takes}`,
  notCarried: (why, takes) => `This /answer could not be carried out: ${why}. The question is still open. ${takes}`,
  edited: (takes) => `An edited comment is not an answer; this /answer was not carried out. Post a new /answer comment. ${takes}`,
  already: 'This question was already answered; this /answer was not carried out.',
  superseded: 'A later /answer to this question replaced this one; this /answer was not carried out.',
  handMerged: 'The pull request was merged by hand: taken as /answer merge.',
  handClosed: 'The pull request was closed without merging: taken as /answer stop.',
  issueClosed: 'The issue was closed: taken as /answer stop. It is left closed.',
});

const replyMarker = (repoName, number, key) => `<!-- engine-reply ${repoName}#${number} ${key} -->`;
// A comment edited after it was posted: its author is not the only one who may have written its text (anyone with write
// access can edit another's comment), so its words are nobody's answer. No times to compare is an edit too (fail closed).
const edited = (c) => typeof c.createdAt !== 'string' || c.updatedAt !== c.createdAt;
// The comments a held item's pass reads (`carry`): after max(lastAnswer, question.id), none of the engine's own.
const answerBatch = (all, cp, mine) => all.filter((c) => c.id > Math.max(cp.lastAnswer || 0, cp.question.id) && !mine(c.login));
// The predicate the readers below take: whether a login is the engine's own (every spelling GitHub gives it), by the client.
// One predicate per pass reads the engine's login and identity source once, however many comments it is asked about.
const engineOf = (github, slug) => pulls.engineMatcher(github, slug);
// What one comment of that read is, by carry's rules in carry's order: `none` (not an /answer), `not-admin` or `unreadable`
// (whoseWord: its author's word does not count, or cannot be read), `edited`, `unusable` ({why}), or `answer` ({word, note}),
// the only kind carry carries out.
function readComment(github, slug, c, offers) {
  const parsed = parseAnswer(c.body, offers);
  if (parsed.kind === 'none') return parsed;
  const word = whoseWord(github, slug, { login: c.login, type: c.type });
  if (word !== 'admin') return { kind: word };
  if (edited(c)) return { kind: 'edited' };
  return parsed;
}
// Whether the next pass of an item with a pending question, held or waiting at Accept, carries out an answer from its issue:
// one comment of answerBatch that readComment reads as an answer, or, at Accept, a verdict label of v6's an admin put on
// (accept.js labelVerdict, the waiting pass's own reading). For `engine status` and the pause line, read while no engine
// carries anything out (storyboard 2: an answer written while no engine runs waits on the issue). A failed read of the
// engine's own account, the comments or the labels throws (GithubError); a permission that cannot be read is not an answer,
// as in carry. accept.js is required when first called: it loads this file.
function answerWaits(github, slug, number, cp) {
  // a question whose id is null is a deputy answer not yet commented (#6815): no comment is read as an answer to it
  if (!cp || !cp.question || cp.question.id === null || !(cp.held || lazy().checkpoint.atAccept(cp))) return false;
  const mine = engineOf(github, slug);
  const all = pulls.comments(github, slug, number);
  if (answerBatch(all, cp, mine).some((c) => readComment(github, slug, c, cp.question.offers).kind === 'answer')) return true;
  return !cp.held && require('./accept').labelVerdict(github, slug, number, cp, all, mine).verdict !== null;
}
// The step the hold was raised at (the question's `where`); a question written before it had one, the item's last step.
const whereOf = (cp) => {
  const w = cp.question && cp.question.where ? cp.question.where : cp.last;
  return { station: w.station, step: w.step };
};
const decidedEvent = (where, decision, extra = {}) => ({ kind: 'decided', ...where, decision, by: 'maintainer', ...extra });
// What a decided event says of the comment it answers: its id, and the time GitHub gave it when it has one (#6806).
const pickupOf = (c) => ({ answer: c.id, ...(typeof c.createdAt === 'string' ? { answeredAt: c.createdAt } : {}) });
// What the maintainer did with the deputy's draft (#6956), for the decided event of his answer -> { draftUse } | {}: {} unless
// the question he answered is the drafted one (checkpoint.draftAsked). Another word than the draft's is not-used; run-again is
// as-written by its word; a change is as-written when his note equals the draft's after white-space collapse only (no
// modelText or scrub on his side), else edited. The draft's note is the drafted call's for the same hold, never keyed on
// deputyCall.ask: a withdrawn question asked again moves only deputyDrafted.ask. No such call: no draft note, so edited.
function draftUseOf(cp, word, note) {
  if (!lazy().checkpoint.draftAsked(cp)) return {};
  const drafted = cp.deputyDrafted;
  if (word !== drafted.answer) return { draftUse: 'not-used' };
  if (word !== 'change') return { draftUse: 'as-written' };
  const call = cp.deputyCall;
  const draftNote = call && call.step === 'drafted' && call.hold === drafted.hold && typeof call.note === 'string' ? call.note : null;
  return { draftUse: draftNote !== null && typeof note === 'string' && collapseWs(note) === collapseWs(draftNote) ? 'as-written' : 'edited' };
}
// A draft he sent, as written or edited, owes its outcome: the checkpoint's draftSent, written with the decided move.
const draftSentOf = (pick) => (pick && (pick.draftUse === 'as-written' || pick.draftUse === 'edited') ? { draftSent: true } : {});
// The `behind` of a change answer's decided event: the item is on its way to a step that runs a worker, and the caller
// (deps.behind, a key "{owner}/{repo}#{N}") says the answer waited behind a running step. Read from the checkpoint the trip back wrote,
// with `patch` laid over it when the decided event goes in the same move as the patch (run-again at Test).
function behindOf(s, patch = {}) {
  if (!s.deps.behind) return {};
  const { checkpoint } = lazy();
  const after = { ...checkpoint.readCheckpoint(s.itemDir), question: null, ...patch };
  return !after.held && !checkpoint.READ_PHASES.includes(checkpoint.phaseOf(after)) ? { behind: s.deps.behind } : {};
}

// -> reply(key, text): posts `text` (scrubbed) with its marker unless `all` (the issue's comments) holds the engine's own
// comment with it already. A failed post is a fault of the setup at `where`.
function replier(s, all, mine, where) {
  const repoName = s.slug.split('/')[1];
  return (key, text) => {
    const mark = replyMarker(repoName, s.number, key);
    if (all.some((c) => mine(c.login) && String(c.body).split(/\r?\n/).includes(mark))) return;
    const me = pulls.viewerLogin(s.github, s.slug); // read before the post: a failed read after it would throw past the side effect
    const posted = pulls.postComment(s.github, s.slug, s.number, `${s.scrub(text)}\n${mark}`);
    if (!posted.ok) throw new (lazy().state.SetupFault)(`the reply could not be posted: ${posted.detail}`, where);
    all.push({ id: posted.id, login: me, body: mark });
  };
}

// -> the newest of `answers` (comments of one read, oldest first) that already holds a carried reply (`REPLY.carried` of any
// answer word, plus the texts of `extraCarried`, which Accept gives its accepted reply): an answer whose carrying-out a kill
// cut off between its reply and its move (or one an earlier release carried out). It is carried out again, whatever was
// posted since; null when there is none. A refusal, a superseded or already-answered reply, or an unusable, edited or
// not-admin reply never marks one: the question was never answered.
function interruptedCarry(s, all, mine, answers, extraCarried = []) {
  const repoName = s.slug.split('/')[1];
  const carried = new Set([...Object.keys(WORDS).map((w) => REPLY.carried(w)), ...extraCarried].map((t) => s.scrub(t)));
  const holds = (c) => {
    const mark = replyMarker(repoName, s.number, `c${c.id}`);
    return all.some((e) => {
      if (!mine(e.login)) return false;
      const lines = String(e.body).split(/\r?\n/);
      return lines.includes(mark) && carried.has(lines.filter((l) => l !== mark).join('\n'));
    });
  };
  for (let i = answers.length - 1; i >= 0; i--) if (holds(answers[i])) return answers[i];
  return null;
}

// -> the reply key of a refusal of `c`, `again` being the read's interrupted carry (or null): `c{id}`, or `c{id}-refused`
// for an interrupted carry, whose `c{id}` already holds the carried reply that a kill cut off before its move.
const refusalKey = (c, again) => (again && again.id === c.id ? `c${c.id}-refused` : `c${c.id}`);

// -> the replies to the other answers of a read, `found` (oldest first) being its answers and `at` the one carried out:
// `superseded` tells each older one a later answer replaced it, `already` tells each newer one (only after an interrupted
// carry) that the question was answered.
function otherReplies(reply, found, at) {
  return {
    superseded: () => { for (const o of found.slice(0, at)) reply(`c${o.c.id}`, REPLY.superseded); },
    already: () => { for (const n of found.slice(at + 1)) reply(`c${n.c.id}`, REPLY.already); },
  };
}

// The end of a stop, an answer or a hand action: one move with `decided` and `ending` (`setAside`, #7015: a stop that keeps
// `ready`, which end.js reads off the ending), then the end every item without a
// merge has (end.js: its `stopped` event, the closing comment, the pull request closed, `ready` removed, the branch kept).
// The first move records `ending.eventDue` and the end's own move, which writes `stopped`, drops it: a repeat of the ending
// that still finds it writes the `stopped` event a kill took between the two, held item or not. The question stays for
// the end's move, which names its step and clears it.
function stopItem(s, where, patch = {}, extra = {}, { setAside = false } = {}) {
  const { end, state } = lazy();
  state.mv(s, { held: null, ending: { reason: 'stop', commented: false, eventDue: true, ...(setAside ? { setAside: true } : {}) }, ...patch }, decidedEvent(where, 'stop', extra));
  return end.endFor(s, 'stop');
}

const NONE = Object.freeze({ taken: false });
// Hand actions on the pull request and the issue, and an admin's `set-aside` label (#7015, only for an item admitted with the
// setting line on), each counted only when the account is an admin and not the engine's own
// (a close or merge by the engine, a bot or a non-admin is taken as nothing, so Merge's own recovery runs). Not after
// land: a merge recorded is not read again. -> { taken: false } | { taken: true, out: null (go on) | a result }.
function handAction(s, cp) {
  if (s.ctx.paused === true || cp.mergeCommit) return NONE; // paused: no answer is carried out (a caller's seam; see the header)
  const { state, shapes, checkpoint } = lazy();
  const mine = engineOf(s.github, s.slug);
  const where = whereOf(cp);
  const counts = (who) => Boolean(who && who.login && !mine(who.login) && whoseWord(s.github, s.slug, who) === 'admin');
  const replyOnce = (key, text) => replier(s, pulls.comments(s.github, s.slug, s.number), mine, where)(key, text);
  if (cp.pr !== null && cp.pr !== undefined) {
    const pr = pulls.pull(s.github, s.slug, cp.pr);
    if (pr.merged && counts(pr.mergedBy)) {
      replyOnce(`merged-pr${cp.pr}`, REPLY.handMerged);
      // merged by hand: no land of the engine's read the guarded files, so none is recorded (Accept says so)
      const owed = checkpoint.draftOwed(cp, 'merged');
      state.mv(s, { held: null, question: null, mergeCommit: pr.mergeCommit, guardedTouched: null, screenTouched: null, squashedByEngine: false, last: { ...shapes.STEPS.LAND, try: 1 }, ...owed.patch }, decidedEvent(where, 'merge', { ...draftUseOf(cp, 'merge', ''), ...owed.event }));
      s.say(s.scrub(`pull request #${cp.pr} was merged by hand: taken as merge`));
      return { taken: true, out: null };
    }
    if (pr.state === 'closed' && !pr.merged) {
      const closed = lastClosed(pulls.issueEvents(s.github, s.slug, cp.pr));
      if (closed && counts(closed.actor)) {
        replyOnce(`closed-pr${cp.pr}-e${closed.id}`, REPLY.handClosed);
        s.say(s.scrub(`pull request #${cp.pr} was closed by hand: taken as stop`));
        return { taken: true, out: stopItem(s, where, {}, draftUseOf(cp, 'stop', '')) };
      }
    }
  }
  const issue = s.github.issue(s.slug, s.number);
  if (String(issue.state || '').toUpperCase() === 'CLOSED') {
    const closed = lastClosed(pulls.issueEvents(s.github, s.slug, s.number));
    if (closed && counts(closed.actor)) {
      replyOnce(`closed-issue-e${closed.id}`, REPLY.issueClosed);
      s.say('the issue was closed by hand: taken as stop');
      return { taken: true, out: stopItem(s, where, {}, draftUseOf(cp, 'stop', '')) };
    }
  }
  return setAsideHand(s, cp, where);
}

// #7015: an admin's `set-aside` on an item admitted with the setting line on is a stop that keeps `ready`; the end's closing
// comment is the one reply. A change that is not an admin's is said once and changes nothing. Read on its own too, for a failing
// base (carry's `only`), which carries out a stop on a held item. An admit file that cannot be read counts as the line off (holds.js's widerAtAdmission).
function setAsideHand(s, cp, where) {
  if (cp.mergeCommit) return NONE;
  const { checkpoint } = lazy();
  let admitted = null;
  try { admitted = checkpoint.readAdmit(s.itemDir); } catch { /* counts as the line off */ }
  if (admitted && admitted.wider === true) {
    const aside = issueLabelState({ github: s.github, slug: s.slug, number: s.number, label: LABELS.SET_ASIDE, permissions: s.permissions });
    if (aside.unreadable !== null) throw unreadableError(s.slug, s.number, aside.unreadable, `${LABELS.SET_ASIDE} label`);
    noticeNotCounted(s.sayLine, s.number, LABELS.SET_ASIDE, aside); // sayLine: the notice names the item itself
    if (aside.on) {
      // a pull request merged already (by the engine before a kill, or by a non-admin) is Merge's recovery to record, not a stop
      if (cp.pr !== null && cp.pr !== undefined && pulls.pull(s.github, s.slug, cp.pr).merged) return NONE;
      s.say('set-aside was put on by an admin: taken as a stop that keeps ready');
      return { taken: true, out: stopItem(s, where, {}, draftUseOf(cp, 'stop', ''), { setAside: true }) };
    }
  }
  return NONE;
}

// The hashes a merge answer approves: the guarded and screen parts of the diff the question was asked about, recorded
// when the hold was raised. A hold recorded without them approves no part (fail closed): the facts step asks again.
function askedHashes(held) {
  const h = held && held.hashes && typeof held.hashes === 'object' ? held.hashes : {};
  return Object.fromEntries(['guarded-file', 'screen-path'].filter((k) => typeof h[k] === 'string').map((k) => [k, h[k]]));
}

// In order: the branch's head checked, then the pull request closed, the push and `refs/engine/base`, the reply and the move.
async function carryMerge(s, cp, { id, self, where, tripBack, materialOf, replied, refuse, pick }) {
  const { checkpoint, shapes, merge, state, start } = lazy();
  const reasons = [...new Set([...(Array.isArray(cp.held.reasons) ? cp.held.reasons : []), cp.held.reason])].filter((r) => shapes.HELD_REASONS.includes(r));
  const allowed = { reasons, hashes: askedHashes(cp.held) };
  const answered = { lastAnswer: id, held: null, question: null, allowed, updating: null };
  const baseRef = s.github.defaultBranch(s.slug);
  const pr = pulls.pull(s.github, s.slug, cp.pr);
  if (pr.state === 'open' && pulls.branchHead(s.github, s.slug, baseRef) === cp.ciOnMain) {
    replied();
    state.mv(s, { ...answered, last: { ...shapes.STEPS.FACTS, try: 1 } }, decidedEvent(where, 'merge', pick));
    s.say(s.scrub(`answer carried out: merge; pull request #${cp.pr} is landed next`));
    return null;
  }
  // Main moved since CI ran: the pull request is closed before anything is pushed, the branch brought up to date, and the
  // next pass opens a new pull request, whose CI run is the one checked. The branch's head is checked first: the commit
  // that was checked, or the engine's own update a kill cut off after its push (`updating`); anything else is not merged.
  // The head check, the copy, the merge and the push are `start.bringUpToDate`'s, which the red-base Test shares (#6614); the
  // pull request is closed through its `beforeMerge`, once the head is known to be the engine's.
  const r = start.bringUpToDate(s, cp, { beforeMerge: () => state.closePullIfOpen(s, cp.pr, where) });
  if (r.state === 'moved') {
    // never carried out, whatever later pass reads it: the answer is used up with one reply saying why, the older answers
    // of the read are replied to as superseded, and the hold stays open for another answer (lastAnswer moves past this
    // comment; an answer of the read newer than it, after an interrupted carry, is read on the next pass)
    const why = 'the branch moved on GitHub since the facts were checked, and not by the engine';
    refuse(REPLY.notCarried(why, takesLine(cp.question.offers)));
    state.put(s, { lastAnswer: self });
    s.say(s.scrub(`the merge answer is not carried out: the branch ${cp.branch} moved on GitHub since the facts were checked, and not by the engine`));
    return null;
  }
  if (r.state === 'conflict') {
    replied();
    state.mv(s, answered, decidedEvent(where, 'merge', { ...pick, mainMoved: true }));
    s.say('answer carried out: merge; the default branch moved and the branch conflicts with it');
    return merge.conflictTrip(s, checkpoint.readCheckpoint(s.itemDir), { files: r.files, where, tripBack, materialOf });
  }
  if (r.state === 'push-refused') return state.waitSetup(s, r.detail || `the branch ${cp.branch} could not be pushed`, where, { suffix: state.PUSH_REFUSED_SUFFIX });
  replied();
  state.mv(s, { ...answered, pr: null, ciOnMain: null, commit: r.commit, ...(r.state === 'merged' ? { base: r.base, ...start.reanchorPatch(s, cp, r.commit) } : {}), pushed: true, last: { ...shapes.STEPS.READ, try: (cp.ends || []).length + 1 } }, decidedEvent(where, 'merge', { ...pick, mainMoved: true }));
  s.say(s.scrub(`answer carried out: merge; the default branch moved, so ${cp.branch} is brought up to date at ${r.commit.slice(0, 7)} and CI runs once more`));
  return null;
}

// run-again (#6809): the step the hold was raised at runs again on the branch brought up to date with main, with no worker
// and no trip (never tripBack: roundTrips, visit and ends stay). In order, as carryMerge: the branch's head checked, the update
// pushed, the reply, then one move. At CI the pull request is closed only once main is known to merge cleanly: just before the
// update's push, or after an update that found the branch current. A conflict with main is refused, not tripped, and leaves the
// pull request open: the question promised no worker and no trip, so change or stop is still to be answered.
// At CI the move clears the pull request and sets `last` at review · read, so the next pass opens a new one whose run is read.
// When main had not moved the new pull request's commit is the old one's: the ids of that commit's runs are recorded first
// (`ciSeen`, a read that fails before the reply), and the CI step never reads them. A no-ci-run hold's repository wait is
// ended before the reply and the move: a kill after it carries the answer out again (an unreplied answer, or interruptedCarry).
function carryRunAgain(s, cp, { id, self, where, replied, refuse, pick, event }) {
  const { state, start, workspace, shapes, merge } = lazy();
  const atCi = runAgainStep(where.station) === 'ci';
  let closed = false;
  const closePull = () => { if (!closed) { state.closePullIfOpen(s, cp.pr, where); closed = true; } };
  const r = start.bringUpToDate(s, cp, atCi ? { beforePush: closePull } : {});
  const notCarried = (why, said) => {
    refuse(REPLY.notCarried(why, takesLine(cp.question.offers)));
    state.put(s, { lastAnswer: self });
    s.say(s.scrub(`the run-again answer is not carried out: ${said}`));
    return null;
  };
  if (r.state === 'moved') {
    return notCarried('the branch moved on GitHub since the facts were checked, and not by the engine', `the branch ${cp.branch} moved on GitHub since the facts were checked, and not by the engine`);
  }
  if (r.state === 'conflict') { // updateFromBase aborted the merge: the working copy is at the checkpoint's commit
    return notCarried('main conflicts with the branch, so the step cannot run again on it; answer change to have a build settle the conflict', `main conflicts with the branch ${cp.branch}`);
  }
  if (r.state === 'push-refused') return state.waitSetup(s, r.detail || `the branch ${cp.branch} could not be pushed`, where, { suffix: state.PUSH_REFUSED_SUFFIX });
  const merged = r.state === 'merged';
  if (atCi) {
    closePull(); // a no-op when the push already closed it
    const ciSeen = merged ? null : merge.seenRuns(s, cp);
    if (cp.question.kind === 'no-ci-run') state.endWaits(s, 'repo');
    replied();
    state.mv(s, {
      lastAnswer: id, held: null, question: null, updating: null, pr: null, ciOnMain: null, ciSeen,
      ...(merged ? { commit: r.commit, base: r.base, pushed: true, ...start.reanchorPatch(s, cp, r.commit) } : {}),
      last: { ...shapes.STEPS.READ, try: (cp.ends || []).length + 1 }, ...draftSentOf(pick),
    }, event || decidedEvent(where, 'run-again', pick));
    s.say(s.scrub(`answer carried out: run-again; CI runs again on ${cp.branch}${merged ? `, brought up to date with main at ${r.commit.slice(0, 7)}` : ''}`));
    return null;
  }
  // At Test: `last` stays at build · commit, so Test runs next; baseRed is cleared, or that Test would bring main in first.
  replied();
  const patch = {
    lastAnswer: id, held: null, question: null, updating: null, baseRed: null,
    // a medium item's current task re-anchors on the merge, so main's files are never its own (#7023)
    ...(merged ? { commit: r.commit, base: r.base, pushed: true, startTree: workspace.headTree(state.at(s)), ...start.reanchorPatch(s, cp, r.commit) } : {}), ...draftSentOf(pick),
  };
  state.mv(s, patch, event || decidedEvent(where, 'run-again', { ...pick, ...behindOf(s, patch) }));
  s.say(s.scrub(`answer carried out: run-again; Test runs again on ${cp.branch}${merged ? `, brought up to date with main at ${r.commit.slice(0, 7)}` : ''}`));
  return null;
}

// The trip of a change answer: the pull request closed, the start chosen, `replied` (the maintainer's carried reply; the deputy has
// none), tripBack with resetTrips, then the `decided` move. `event` is that move's event: the maintainer's by default (#6815: the
// deputy passes its own, and no `pick`, so no `pickup` is written). A deputy note is a list of one item under deputy.NOTE_HEADING.
async function changeTrip(s, cp, { id, note, where, tripBack, materialOf, replied = () => {}, pick, event }) {
  const { workspace, state, start } = lazy();
  state.closePullIfOpen(s, cp.pr, where);
  // Before Merge (a hold raised at Build or Test) the new visit keeps the recorded start, tree and card together
  // (step-start.js: "everything else keeps both as recorded"): the card the held worker left is not the card of that tree.
  let from = { startTree: cp.startTree, startCard: cp.startCard === undefined ? null : cp.startCard };
  if ((cp.pr !== null && cp.pr !== undefined) || where.station === 'merge') {
    start.ensureCopy(s, cp); // at Merge the change starts from the commit that was tested, and the card of the worker that passed
    from = { startTree: workspace.headTree(state.at(s)) };
  }
  replied();
  // `question` stays until the decided event below clears it (finishDecided writes that event after a kill)
  const out = await tripBack(s, cp, {
    reason: 'change', where, tryNo: Math.max(1, cp.last.try || 1), ...from, added: [], resetTrips: true,
    material: () => ({ ...materialOf(s, cp), note }),
    patch: { pr: null, ciOnMain: null, allowed: null, lastAnswer: id, held: null, ...(pick === undefined ? {} : { pickup: pick }) },
  });
  state.mv(s, { question: null, pickup: null, ...draftSentOf(pick) }, event || decidedEvent(where, 'change', { ...pick, ...behindOf(s) }));
  return out;
}

// A question with no hold and no ending: a change answer's trip back was written and a kill took its `decided` event,
// which is written now: the deputy's, rebuilt from the checkpoint, when the deputy's commented change is the question's answer
// (its ask is the item's last), else the maintainer's.
const deputyChange = (cp) => {
  const call = cp.deputyCall;
  return Boolean(call) && call.step === 'commented' && call.answer === 'change' && call.ask === cp.asked;
};
function finishDecided(s, cp) {
  const { state, deputy } = lazy();
  state.mv(s, { question: null, pickup: null, ...draftSentOf(cp.pickup) }, deputyChange(cp) ? deputy.eventFor(s, cp) : decidedEvent(whereOf(cp), 'change', cp.pickup || {}));
}

// One held item's pass. -> null when an answer or a hand action moved it (the loop goes on), else a result: the held one,
// or the end the answer led to.
// `only` (a failing base, #7000): the words carried out, the others left unread: no reply to any comment, `lastAnswer` unmoved, and no hand action.
async function carry(s, cp, { tripBack, materialOf, only = null }) {
  const { checkpoint, files, state } = lazy();
  const heldOut = () => {
    if (!s.deps.quietWaits) s.say(`held (${cp.held.reason}): ${cp.held.text}`); // the engine's minute retries say it once
    return { end: 'held', reason: cp.held.reason, text: cp.held.text, before: true };
  };
  if (s.ctx.paused === true) return heldOut(); // a paused engine carries out no answer (a caller's seam; see the header)
  if (!only) {
    const hand = handAction(s, cp);
    if (hand.taken) return hand.out;
  } else if (only.includes('stop')) {
    const hand = setAsideHand(s, cp, whereOf(cp)); // a failing base carries out a stop: an admin's set-aside is one
    if (hand.taken) return hand.out;
  }
  if (!cp.question) return heldOut(); // an old checkpoint: no pending question
  if (cp.question.id === null) return heldOut(); // a deputy answer not yet commented (#6815): nothing on the issue answers it
  const where = whereOf(cp);
  const mine = engineOf(s.github, s.slug);
  const all = pulls.comments(s.github, s.slug, s.number);
  let batch = answerBatch(all, cp, mine);
  const reply = replier(s, all, mine, where);
  const { offers } = cp.question;
  const found = []; // the read's answers, oldest first: the newest is carried out
  let newestWord = null; // `only`: the newest answer's word; one outside `only` is carried out as today, so nothing is
  for (const c of batch) {
    const parsed = readComment(s.github, s.slug, c, offers);
    if (only) {
      if (parsed.kind === 'answer') {
        newestWord = parsed.word;
        if (only.includes(parsed.word)) found.push({ c, parsed });
      }
      continue;
    }
    if (parsed.kind === 'not-admin' || parsed.kind === 'unreadable') reply(`c${c.id}`, REPLY.notAdmin);
    else if (parsed.kind === 'edited') reply(`c${c.id}`, REPLY.edited(takesLine(offers)));
    else if (parsed.kind === 'unusable') reply(`c${c.id}`, REPLY.unusable(files.collapse(parsed.why, 200), takesLine(offers)));
    else if (parsed.kind === 'answer') found.push({ c, parsed });
  }
  if (only && !only.includes(newestWord)) found.length = 0;
  if (found.length === 0) {
    if (batch.length > 0 && !only) state.put(s, { lastAnswer: batch[batch.length - 1].id });
    return heldOut();
  }
  // the words left unread stay unread: this read ends at the newest answer it carries out
  if (only) batch = batch.filter((c) => c.id <= found[found.length - 1].c.id);
  if (await state.stopped(s.signal)) return state.interruptedEnd(s);
  // the newest answer, unless a kill cut off one already being carried out: that one keeps its reply and is carried out again
  const again = interruptedCarry(s, all, mine, found.map((f) => f.c));
  const at = again ? found.findIndex((f) => f.c === again) : found.length - 1;
  const { c, parsed } = found[at];
  const { superseded, already } = otherReplies(reply, found, at);
  // the reply, and one to each other answer of the same read: posted by the word's own path once its work can no longer
  // fault, before its move
  const replied = () => { reply(`c${c.id}`, REPLY.carried(parsed.word)); superseded(); already(); };
  // past the newest comment of the read, for replied(): the other answers in it were replied to by it
  const id = batch[batch.length - 1].id;
  const fresh = checkpoint.readCheckpoint(s.itemDir);
  // a refusal leaves the question open: the newer answers are not replied to, and lastAnswer at this one reads them next.
  // An interrupted carry's answer already holds its carried reply under `c{id}`, which would swallow the refusal, so the
  // refusal of its re-run takes its own key and is posted beside it.
  const refuse = (text) => { reply(refusalKey(c, again), text); superseded(); };
  const pick = { ...pickupOf(c), ...draftUseOf(cp, parsed.word, parsed.note) };
  const opts = { id, self: c.id, note: parsed.note, where, tripBack, materialOf, replied, refuse, pick };
  if (parsed.word === 'stop') { replied(); s.say('answer carried out: stop'); return stopItem(s, where, { lastAnswer: id }, pick); }
  if (parsed.word === 'change') return changeTrip(s, fresh, opts);
  if (parsed.word === 'run-again') return carryRunAgain(s, fresh, opts);
  if (parsed.word === 'merge') return carryMerge(s, fresh, opts);
  // a word of WORDS this path does not carry out (accept and take-out are Accept's): refused, never merged; the question stays open
  refuse(REPLY.notCarried(`a held question does not carry out ${parsed.word}`, takesLine(offers)));
  state.put(s, { lastAnswer: c.id });
  s.say(s.scrub(`the ${parsed.word} answer is not carried out: a held question does not carry it out`));
  return null;
}

// After a question was answered and none is pending: each later `/answer` (any author but the engine) gets one
// already-answered reply, and `lastAnswer` moves past what was read. A failed read or post is left for the next pass.
function lateAnswers(s, cp) {
  if (s.ctx.paused === true || !cp.lastAnswer || cp.question) return; // paused: nothing is read (a caller's seam; see the header)
  const { state } = lazy();
  let seen = null;
  try {
    const mine = engineOf(s.github, s.slug);
    const all = pulls.comments(s.github, s.slug, s.number);
    const reply = replier(s, all, mine, whereOf(cp));
    for (const c of all.filter((x) => x.id > cp.lastAnswer)) {
      if (!mine(c.login) && parseAnswer(c.body, Object.keys(WORDS)).kind !== 'none') reply(`c${c.id}`, REPLY.already);
      seen = c.id;
    }
  } catch (err) {
    // a failed read or post is asked again on the next pass; any other throw is a fault of the code and is not swallowed
    if (!(err instanceof state.SetupFault) && !(err && err.name === 'GithubError')) throw err;
  }
  if (seen !== null) state.put(s, { lastAnswer: seen });
}

module.exports = { WORDS, NOTE_MAX, runAgainStep, REPLY, answerHead, parseAnswer, takesLine, whoseWord, answerWaits, carry, handAction, lateAnswers, finishDecided, changeTrip, carryRunAgain, whereOf, pickupOf, draftUseOf, draftSentOf, behindOf, readComment, answerBatch, engineOf, replier, decidedEvent, interruptedCarry, otherReplies, refusalKey, edited };
