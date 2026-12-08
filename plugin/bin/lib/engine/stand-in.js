'use strict';
// The stand-in "Clean accepts" (#6813): rule 1, the decision, the day's count and the texts it writes.
//   RULE         the rule the maintainer hands over by number; a change to what it answers, reads or may give is a new number
//   decide       pure: answer for the maintainer, or the first reason it does not (WHY, in order)
//   usedToday    the answers given today in one repository on this machine: the `decided` events by the stand-in, plus the
//                other items' decisions whose event is not appended yet (counted once each, never by both)
//   answerText, markerLine, noticeText, noticeMarker, standInEvent   the comment, its marker, the notice and the event
// No model call and no process start: nothing here requires a worker or a launcher.
const path = require('node:path');
const checkpoint = require('./checkpoint');
const files = require('./files');
const shapes = require('./shapes');
const question = require('./question');
const { cutAtLine, HELD_EVENT_MAX } = require('./item-state');

const RULE = Object.freeze({
  name: 'clean-accepts',
  number: 1,
  answers: 'accept',
  reads: 'the mark needs no reading',
  text: 'it accepts when review left no note, the reviewer\'s verdict is "nothing sensitive", no guarded file or screen path was touched or you answered the item\'s merge yourself, the item was not changed after its merge, and the deputy answered no hold of it.',
});

// The reasons no stand-in answered, in the order they are checked.
const WHY = Object.freeze(['error', 'off', 'older-rule', 'needs-reading', 'over-limit']);

// settings: { on, rule, limit } | { unreadable }; needsReading: the mark's verdict; used: answers given today.
function decide({ settings, needsReading, used, rule = RULE }) {
  // fail closed: settings that are not an object, are marked unreadable, or carry a limit that is not an integer never answer
  if (settings === null || typeof settings !== 'object' || settings.unreadable !== undefined || !Number.isInteger(settings.limit)) return { answer: false, why: 'error' };
  if (!settings.on) return { answer: false, why: 'off' };
  if (settings.rule !== rule.number) return { answer: false, why: 'older-rule', handed: settings.rule, runs: rule.number };
  if (needsReading) return { answer: false, why: 'needs-reading' };
  if (used >= settings.limit) return { answer: false, why: 'over-limit' };
  return { answer: true, rule: rule.number, count: used + 1 };
}

// The UTC date of an ISO time, or null when it does not parse.
const dayOf = (at) => { const ms = Date.parse(at); return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null; };

// A checkpoint's decision to answer whose event is not appended yet: no verdict, or the stand-in's own event still pending.
// A pending event already in events.jsonl (a kill after the append, before `pending` was cleared) is counted by the event, as replayPending's append skips it.
const openDecision = (cp, keys) => !cp.verdict || Boolean(cp.pending && cp.pending.by === 'clean-accepts' && !keys.has(cp.pending.key));

// `checkpoints` and `events` (every item's, in file order), when given, are what the caller read already.
function usedToday({ dir, slug, number, now, checkpoints = null, events = null }) {
  const day = dayOf(files.isoOf(now));
  const all = events || shapes.parseEventLines(files.readText(path.join(dir, 'events.jsonl')) || '').map((l) => l.event);
  let used = all.filter((e) => e && e.kind === 'decided' && e.by === 'clean-accepts' && e.repo === slug && typeof e.at === 'string' && dayOf(e.at) === day).length;
  const keys = new Set(all.filter((e) => e && typeof e.key === 'string').map((e) => e.key));
  for (const cp of checkpoints || checkpoint.readItems(dir)) {
    const it = checkpoint.itemOf(cp.item);
    if (!it || it.repo !== slug || it.number === number) continue;
    if (cp.standIn && cp.standIn.answer === true && cp.standIn.day === day && openDecision(cp, keys)) used += 1;
  }
  return used;
}

const markerLine = (repoName, number, ask) => `<!-- engine-accept ${repoName}#${number} q${ask} clean-accepts -->`;
const noticeMarker = (handed, runs) => question.noticeMarker(RULE.name, handed, runs);

// The comment that is the answer; the caller passes it through holds.quiet and s.scrub as every posted text. `facts`: the
// question's fact lines (route, what changed, review, readings, guarded files), without its answer rows.
function answerText({ repoName, number, ask, pr, mergeCommit, markText, facts = [] }) {
  return [
    `Accepted for you · ${repoName} #${number} · by the stand-in "Clean accepts"`,
    `  Already on main: pull request #${pr}, merged as ${String(mergeCommit || '').slice(0, 7)}`,
    `  Needs reading: no (${markText})`,
    ...facts,
    'To overrule within 7 days, as the first line of a comment on this issue:',
    '  /answer change <note>',
    '  /answer take-out <note>',
    markerLine(repoName, number, ask),
  ].join('\n');
}

// The comment on the settings issue when the maintainer handed over a rule number this engine does not run.
function noticeText({ repoName, handed, runs, rule = RULE }) {
  return [
    `"Clean accepts" is off in ${repoName}: you handed over rule ${handed}; this engine runs rule ${runs}.`,
    `Rule ${runs}: ${rule.text}`,
    `To switch it on: /set clean-accepts on rule ${runs}`,
    noticeMarker(handed, runs),
  ].join('\n');
}

const standInEvent = (where, { rule, count, comment, text }) => ({
  kind: 'decided', ...where, decision: 'accept', by: 'clean-accepts', rule, count, comment, text: cutAtLine(text, HELD_EVENT_MAX),
});

module.exports = { RULE, WHY, decide, usedToday, dayOf, answerText, markerLine, noticeText, noticeMarker, standInEvent };
