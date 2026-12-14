'use strict';
// The medium route's review notes (#7024): the decisions about them that the engine (run-item.js's noteTrips, taskPhase,
// taskPassed, planCheckPhase, fixRead and fixRouted) and the replay harness (tools/engine-replay-score/score-item.js's taskBuilds,
// planCheckTries and fixReads) both take, so both take them by this code; the order they are taken in is mirrored by hand.
// noteTask turns a review note into a plan task so the task loop builds it; noteOf finds the note whose task a task number is, and
// noteTaskNumbers every note's task; noteFinding is a note as its task's `finding` material; notesHold is the all-or-nothing trip
// budget for the notes; passedPatch is what a passed task records on its note; fixMaterial is what a fix read is sent and asked
// about, and fixRouting which notes a routed fix read leaves waiting and which open findings it lists. Pure but for the default
// file-existence check of noteTask and the CHECKPOINT_INVALID throw of noteFinding (a note that is not an open finding of
// findings.json).
const fs = require('node:fs');
const path = require('node:path');
const { isRepoRelative, PLAN_TITLE_MAX } = require('./shapes');
const { canonicalPath } = require('../issues/blast-radius');
const findings = require('./findings');
const checkpoint = require('./checkpoint');

const SPAN = /`([^`\n]+)`/g;
const bare = (s) => s.trim().replace(/:\d+(?:[-:]\d+)*$/, '');

// A note made a plan task. `files`: the note's `where`, then each backticked path of its text, each with a :N or :N-M suffix
// dropped, kept when repository-relative, existing, and not refused by the door's `pathReason` (door.js's, handed in with the
// project card and the release, as the plan check asks it of a planner's task), so a note never points a build at a path the
// planner may not name. `doneWhen` and `tests` are empty: a note is no done-when line of the item, and names no test to run;
// the task's own Test and the whole change's Test still run. A note that names no file left gets the last task's files: the
// change it is about is most likely there, and a task with no file is one the plan check sends back to the planner.
function noteTask(finding, plan, { workDir, built = [], fileExists, pathReason, card, release, scrub } = {}) {
  if (typeof pathReason !== 'function') throw new TypeError('noteTask needs the door\'s pathReason, with the card and release');
  const exists = fileExists || ((rel) => {
    try { return fs.statSync(path.join(workDir, rel)).isFile(); } catch { return false; }
  });
  const refused = (rel) => pathReason([canonicalPath(rel)], { card, release }) !== null;
  const text = String(finding.text || '').trim();
  const candidates = [finding.where, ...[...text.matchAll(SPAN)].map((m) => m[1])]
    .filter((c) => typeof c === 'string' && c.trim() !== '').map(bare);
  const files = [];
  for (const rel of candidates) {
    if (isRepoRelative(rel) && !files.includes(rel) && exists(rel) && !refused(rel)) files.push(rel);
  }
  const tasks = plan.tasks;
  if (files.length === 0 && tasks.length > 0) files.push(...tasks[tasks.length - 1].files);
  // the title passes the path scrub before its cut, so a machine path is never cut short of the scrub's reach
  const said = typeof scrub === 'function' ? scrub(text) : text;
  const sentence = /^[\s\S]*?\.(?=\s|$)/.exec(said);
  const title = (sentence ? sentence[0] : said).trim().slice(0, PLAN_TITLE_MAX);
  return {
    n: tasks.reduce((max, t) => Math.max(max, t.n), 0) + 1,
    title,
    files,
    doneWhen: [],
    tests: [],
    after: [...built].sort((a, b) => a - b),
    needs: [],
  };
}

const lastOf = (note) => note.last || note.n;

// The review note (reviewFix.notes) whose task task n is, or one a split made of it (n to last); undefined when n is no note's.
const noteOf = (reviewFix, n) => ((reviewFix && reviewFix.notes) || []).find((x) => n >= x.n && n <= lastOf(x));

// The task numbers of the notes' tasks, each note's n to last, in a plan of `planLength` tasks. While a split of task
// `split.n` of a plan of `split.of` tasks waits (tasks.split, renumbered only once its plan check passes), the notes are
// numbered as that renumbering will number them (checkpoint.renumberNotesAfterSplit), so a split note's new tasks are its own.
// The plan check counts the planner's tasks alone against limits.medium.tasks: the notes' are not the planner's.
function noteTaskNumbers(reviewFix, split, planLength) {
  const fix = split ? checkpoint.renumberNotesAfterSplit(reviewFix, { n: split.n, of: split.of, newOf: planLength }) : reviewFix;
  return ((fix && fix.notes) || []).flatMap((x) => Array.from({ length: lastOf(x) - x.n + 1 }, (_, i) => x.n + i));
}

const withNote = (fix, id, patch) => ({ ...fix, notes: fix.notes.map((x) => (x.id === id ? { ...x, ...patch } : x)) });

// A review note as its task's `finding` material: findingMaterial's entry for that one finding of `doc`.
function noteFinding(doc, id) {
  const one = findings.findingMaterial({ findings: ((doc && doc.findings) || []).filter((f) => f.id === id) });
  if (one.length !== 1) throw checkpoint.named('CHECKPOINT_INVALID', `review note ${id} is not an open finding of findings.json`);
  return one;
}

// All or nothing: `open` notes would each take one trip of the item, which has made `itemTrips` of its `tripsPerItem`. When
// they would pass it, no note is made a task, and the words of the third-trip-back hold (cause `finding`) are returned; else null.
function notesHold(open, itemTrips, tripsPerItem) {
  if (itemTrips + open <= tripsPerItem) return null;
  return {
    found: `${open} review note${open === 1 ? '' : 's'} would each need a trip back to build (finding); no note is made a task, and it takes a decision from you`,
    checked: `the item has made ${itemTrips} of its ${tripsPerItem} trips back (${open} more would pass it)`,
  };
}

// What task n, a task of `note`, records on the note when its Test passes at `commit`. `changed` is the files the task changed
// itself (never what main brought in); `readCard` reads the card its build left, called only when the card is recorded. Each task
// of a note a split made adds its own files to the note's partFiles; the last records the fix with all of them as its files.
function passedPatch(note, n, { changed, commit, readCard }) {
  const files = [...new Set([...(note.files || []), ...(note.partFiles || []), ...changed])].sort();
  // a note whose range is recorded, one of whose tasks passes again (the whole change's Test sent it back to it, taskOfFailure):
  // the range ends at this commit and holds this task's files too; the note's last task built again also leaves the card its fix
  // read is sent
  if (note.to !== undefined) return { to: commit, files, ...(lastOf(note) === n ? { card: readCard() || '' } : {}) };
  // the last task of the note (its only one, or the last a split made of it): the fix is recorded, from the commit its first task
  // began at; partFiles is folded into files and dropped, so a later pass of a part starts from the recorded files alone
  if (lastOf(note) === n) return { from: note.start, to: commit, files, card: readCard() || '', partFiles: undefined };
  // an earlier task a split made of the note: its files wait in partFiles for the last task's record
  return { partFiles: files };
}

const isOpen = (doc, id) => findings.openFindings(doc).some((f) => f.id === id);

// What a fix read of note `id` is sent and asked about: the note as its finding and its id, while it is open. A later read of a
// fix whose note an earlier read of it closed (limits.medium.fixReads above 1) is sent neither: it reads the fix for new notes.
// -> { finding, openIds }
const fixMaterial = (doc, id) => (isOpen(doc, id) ? { finding: noteFinding(doc, id), openIds: [id] } : { finding: undefined, openIds: [] });

// A fix read of note `id` routed: the notes still to be read (each read fewer than `fixReads` times, this read of `id` counted;
// `readsOf(note)` is a note's reads before this read) stay `waiting`, open; every other open finding of `doc` is `listed`, left as
// is (a note found in a fix read is never made a task again). -> { waiting: Set of ids, listed: [findings of doc] }
function fixRouting(doc, notes, id, { fixReads, readsOf = (x) => x.reads || 0 }) {
  const after = (x) => readsOf(x) + (x.id === id ? 1 : 0);
  const waiting = new Set(notes.filter((x) => after(x) < fixReads).map((x) => x.id));
  return { waiting, listed: doc.findings.filter((f) => f.state === 'open' && !waiting.has(f.id)) };
}

module.exports = { noteTask, noteOf, noteTaskNumbers, withNote, noteFinding, notesHold, passedPatch, fixMaterial, fixRouting };
