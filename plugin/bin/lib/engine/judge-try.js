'use strict';
// What one worker try's end was (#6384, #6385): the per-try judging of Build and Review, in one place for the engine
// (run-item's judge and judgeReview) and the replay harness (tools/engine-replay-score/score-item.js's buildTries and
// reviewTries), so the harness scores the tries the engine would take. It writes nothing: what an end costs (a checkpoint
// patch, a hold, a not-run reason) stays with each caller. An end's `entry` is the shape tries.js reads.
// givesBackAtBuild (#7018) is the one decision of whether a Build try's card gives the item back on a Needs line: run-item's
// afterWorker (before judge) and the replay harness (after launchEnd) both call it.
// partialSplitEnd (#7216) is the one decision of whether a medium task's tries ended on a partial card, so the task splits
// rather than holds: buildEnd keeps a partial card's `Open:` text on its entry (`open`, cut at WORK_LEFT_MAX) for the split.
const tries = require('./tries');
const { CARD_LABELS, GIVEN_BACK_NEEDS, cardOpenReading } = require('./shapes');

// What a launch's end says before any card or reply is read: a fault of the setup (an over-limit material, a worker that could
// not log in, a launch error), or a stop. -> null when neither.
function launchEnd(r) {
  if (r.setupFault) return { fault: r.detail };
  if (r.refused) return { fault: `a material kind is over its limit (${r.refused.join(', ')})` };
  // a worker that cannot log in (#6668): a fault of the account, not a try; `authError` is the launcher's error line
  if (r.outcome === 'died' && r.authFailed) return { fault: `the worker could not log in: ${r.authFailed}`, authError: r.authFailed };
  if (r.outcome === 'died' && r.reason === 'launch-error') return { fault: r.detail || 'the worker could not be started' };
  if (r.outcome === 'interrupted' && r.reason !== 'silence') return { interrupted: r.reason };
  return null;
}

// What a partial card's `Open:` text may keep on an end, in characters: plan.split's `work-left` material limit in process.json,
// which judge-try.test.js holds equal (an Open text over that limit throws in splitInput before splitVisit can drop it).
const WORK_LEFT_MAX = 2000;

// A card's `Open:` section as text: lines joined, trimmed, cut at WORK_LEFT_MAX. -> '' when it has none.
function openText(card) {
  if (!card || typeof card.text !== 'string') return '';
  const read = cardOpenReading(card.text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n'));
  return read ? read.section.join('\n').trim().slice(0, WORK_LEFT_MAX) : '';
}

// A Build try's end, after launchEnd found neither. `stage()` is asked only for a done card: it returns build.builtTree's
// result, and the try passed when that is a whole stream with a change. `emptyDone` (a task visit of the medium route, #7023):
// a done card over a whole stream with no change passes too, as a task whose done-when was already met; its own Test decides.
// -> { passed: true, built } | { entry, built? } (`built` when stage was asked)
function buildEnd(r, stage, { emptyDone = false } = {}) {
  const card = r.card || { status: 'none' };
  if (r.outcome === 'interrupted') return { entry: { outcome: 'interrupted', reason: 'silence', card: null } };
  if (r.outcome === 'died') return { entry: { outcome: 'died', reason: r.reason, card: null } };
  if (card.status === 'gap') return { entry: { outcome: r.outcome, reason: r.reason, card: 'gap', question: card.question || '', reading: card.reading || null } };
  if (r.outcome === 'ceiling') return { entry: { outcome: 'ceiling', reason: r.reason, card: card.status } };
  if (card.status === 'done') {
    const built = stage();
    if (!built.incompleteStream && (!built.noChange || emptyDone)) return { passed: true, built };
    return { entry: { outcome: 'ended', reason: null, card: 'none' }, built };
  }
  if (card.status === 'partial') {
    const open = openText(card);
    return { entry: { outcome: 'ended', reason: null, card: 'partial', ...(open ? { open } : {}) } };
  }
  return { entry: { outcome: 'ended', reason: null, card: card.status } };
}

// A Review try's end, after launchEnd found neither. The reviewer edits nothing, so a try that is to be continued takes no
// start: a valid reply is the pass, an invalid or missing one an end with card `invalid`, a ceiling an end with card `none`.
// -> { passed: true } | { entry }
function reviewEnd(r) {
  if (r.outcome === 'interrupted') return { entry: { outcome: 'interrupted', reason: 'silence', card: null } };
  if (r.outcome === 'died') return { entry: { outcome: 'died', reason: r.reason, card: null } };
  if (r.outcome === 'ceiling') return { entry: { outcome: 'ceiling', reason: r.reason, card: 'none' } };
  if (r.reply && r.reply.ok) return { passed: true };
  return { entry: { outcome: 'ended', reason: null, card: 'invalid' } };
}

// An end whose next try continues it (a ceiling or a partial card, with a try left after the `ends` count it is one of)
// gets the engine's account of it, for the next try's `earlier-try` material. -> whether it is to be continued
function continueEnd(entry, r, { workDir, ends, tries: allTries }) {
  if (tries.familyOf(entry) !== 'ceiling' || ends >= allTries) return false;
  entry.account = tries.accountOf({ outputFile: r.outputFile, workDir, outcome: entry.outcome, reason: entry.reason, card: entry.card, block: r.block });
  return true;
}

// The needs a Build card can give an item back on (#7018): the give-back needs but `large` (a plan's word), the `github` one
// only when its done-when is yes.
const BUILD_GIVE_BACK_NEEDS = Object.freeze(GIVEN_BACK_NEEDS.filter((n) => n !== 'large' && n !== 'github'));

// A card section as one line: the label line's rest plus the lines after it up to the next card label or Needs: line.
function cardSection(lines, label) {
  const at = lines.findIndex((l) => l.startsWith(label));
  if (at < 0) return '';
  let end = lines.findIndex((l, i) => i > at && (l.startsWith('Needs:') || CARD_LABELS.some((c) => l.startsWith(c))));
  if (end < 0) end = lines.length;
  return [lines[at].slice(label.length), ...lines.slice(at + 1, end)].join(' ').replace(/\s+/g, ' ').trim();
}

// Whether a Build try that ended with a block gives the item back: the card names a need on its Needs: line and the run is
// `wider` (the boolean true, nothing else). Reads `r.card.need` as build.cardResult parsed it, never the line again.
// -> { need, words, built } (`built`: the card's Did and Changed text, null when both are empty) | null
function givesBackAtBuild(r, { wider } = {}) {
  if (wider !== true || !r || (r.outcome !== 'ended' && r.outcome !== 'ceiling')) return null;
  const card = r.card;
  if (!card || !card.need || typeof card.text !== 'string') return null;
  if (!['done', 'partial', 'gap'].includes(card.status)) return null;
  const { need, words, doneWhen } = card.need;
  if (!(BUILD_GIVE_BACK_NEEDS.includes(need) || (need === 'github' && doneWhen === true))) return null;
  const lines = card.text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const did = cardSection(lines, 'Did:');
  const changed = cardSection(lines, 'Changed:');
  const built = [did, changed && `Changed: ${changed}`].filter(Boolean).join(' ') || null;
  return { need, words, built };
}

// Whether a task's tries ended on a partial card (#7216): tries.decidingEnd, the end afterEnds decides its hold by, is an ended
// try with a partial card. -> that end, else null (an empty `ends` too)
function partialSplitEnd(ends) {
  if (!Array.isArray(ends) || !ends.length) return null;
  const last = tries.decidingEnd(ends);
  return last && last.outcome === 'ended' && last.card === 'partial' ? last : null;
}

module.exports = { launchEnd, buildEnd, reviewEnd, continueEnd, givesBackAtBuild, partialSplitEnd, WORK_LEFT_MAX };
