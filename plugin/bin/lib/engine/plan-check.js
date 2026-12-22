'use strict';
// The plan check (#7022): after the planner visit writes plan.json and before any build visit, one verdict on the plan.
//  - checkPlan({ proc, plan, doneWhen, card, planState, pathReason, sizeOfTask, release, noteTasks }) is pure: it reads only
//    its arguments and calls the two functions it is handed (pathReason, door.js's, and sizeOfTask, sizeOfTaskFor's below) and
//    two pure path helpers (blast-radius's canonicalPath, shapes's isRepoRelative). `noteTasks` (default none) are the numbers
//    of the tasks review notes made (#7024, review-notes.js's noteTaskNumbers): checked as any task, never counted against
//    the task limit.
//  - Closed set: the verdict is exactly one of
//      { kind: 'passed' }
//      { kind: 'split', tasks }                                  tasks that do not fit a build visit, in number order
//      { kind: 'give-back-large', cause }                        cause: over-tasks | plan-ceiling | plan-too-large | no-split-left
//      { kind: 'give-back-path', task, file, reason, words }     reason: the door's code, words: door.REASON_WORDS[reason]
//      { kind: 'give-back-need', task, word, words }             a need no engine worker may meet
//      { kind: 'replan', missing: { doneWhen, noFiles } }        done-when lines no task holds, tasks that name no file
//    (largeWords also words the causes the plan check's callers name themselves: no-renumber, split-ceiling, split-too-large)
//    A plan state, a large cause, a door reason or a need word outside it is refused with a thrown Error, never given a verdict.
//  - startSplit(s, cp, n, { event }) and splitTask(s, cp, n): the moves that begin a split of task n (run-item.js's plan check,
//    and One task a visit's split at Build).
//  - Reading order (a contract): the first match decides. The plan state (too-large, ceiling); more of the planner's tasks than
//    the medium route's limit; replan; per task in number order, the door's path reason; per task, then per need, a need other
//    than `other` and other than a `github` need no done-when line depends on; the size of every task; else passed.
const { NEEDS_WORDS, NEED_GITHUB, NEED_OTHER, STEPS, isRepoRelative } = require('./shapes');
const { sizeVisit, keyFileEntry } = require('./visit-size');
const { keyFileTexts, planStep, planSha } = require('./plan');
const { conventionsFor } = require('./paths');
const { canonicalPath } = require('../issues/blast-radius');
const { REASON_WORDS } = require('./door');
const { mv, put, without } = require('./item-state');

const PLAN_STATES = Object.freeze(['written', 'ceiling', 'too-large']);
const LARGE_FOR_STATE = Object.freeze({ ceiling: 'plan-ceiling', 'too-large': 'plan-too-large' });

const LARGE_CAUSES = Object.freeze(['over-tasks', 'plan-ceiling', 'plan-too-large', 'no-split-left', 'no-renumber', 'split-ceiling', 'split-too-large']);

const refuse = (state, by = 'checkPlan') => new Error(`${by}: ${state} is not a state the plan check knows; add it to the closed set`);

// The words a large give-back carries (LARGE_WORDS of the plan, rendered: the task limit is the process data's, never a frozen string). `where` names the trigger, not
// the station: no-split-left has a Plan sentence (a split asked because a task does not fit a visit, the plan check's or a task
// visit's, with none left) and a Build sentence (a task's build visit that ended at the context ceiling, with none left).
// no-renumber (a plan change around tasks already built) is Build's alone; split-ceiling and split-too-large (the split visit's
// own ends) and the others read the same at either station.
function largeWords(cause, proc, where = 'plan') {
  switch (cause) {
    case 'over-tasks': return `the plan needs more than ${proc.limits.medium.tasks} tasks`;
    case 'plan-ceiling': return 'the plan visit ended at the ceiling';
    case 'plan-too-large': return 'the plan visit is too large to start';
    case 'split-ceiling': return 'the split visit ended at the ceiling';
    case 'split-too-large': return 'the split visit is too large to start';
    case 'no-renumber':
      if (where === 'build') return 'the plan would change around the tasks already built';
      throw refuse(where, 'largeWords');
    case 'no-split-left':
      if (where === 'plan') return 'a task does not fit a visit and the planner has no split left';
      if (where === 'build') return 'a build visit ended at the ceiling and the planner has no split left';
      throw refuse(where, 'largeWords');
    default: throw refuse(cause, 'largeWords');
  }
}

// The words a give-back during a task split carries, one mapping for run-item's splitPath and the replay harness's splitPath alike:
// a split asked because the visit ended at the context ceiling takes Build's sentence, one asked because a visit does not fit
// takes Plan's. A 'partial' trigger takes Plan's too, but never prints no-split-left: two partial ends ask a split only with one left.
function splitWords(cause, proc, trigger) {
  return largeWords(cause, proc, trigger === 'ceiling' ? 'build' : 'plan');
}

// The need and words a give-back verdict carries to the give-back act, one mapping for run-item's planCheckPhase and the replay
// harness's planCheckTries alike: a large cause takes its Plan sentence, a path the door's words after the file, a need the
// planner's words and its task. Any other verdict is refused. -> { need, words }
function givingBack(verdict, proc, where = 'plan') {
  switch (verdict.kind) {
    case 'give-back-large': return { need: 'large', words: largeWords(verdict.cause, proc, where) };
    case 'give-back-path': return { need: 'protected', words: `${verdict.file}: ${verdict.words}` };
    case 'give-back-need': return { need: verdict.word, words: `${verdict.words} (task ${verdict.task})` };
    default: throw refuse(verdict.kind, 'givingBack');
  }
}

// Whether the item has no split left: `splits` (the checkpoint's count, none read as 0) at limits.medium.splits.
const noSplitLeft = (splits, proc) => (splits || 0) >= proc.limits.medium.splits;

const lineNo = (line) => (typeof line === 'number' ? line : line.n);
const byNumber = (plan) => [...plan.tasks].sort((a, b) => a.n - b.n);

function checkPlan({ proc, plan, doneWhen, card, planState, pathReason, sizeOfTask, release, noteTasks = [] }) {
  // the plan's shape (tasks with files, doneWhen and needs arrays) is validated upstream, by validatePlan through readPlan
  if (!PLAN_STATES.includes(planState)) throw refuse(planState);
  if (planState !== 'written') return { kind: 'give-back-large', cause: LARGE_FOR_STATE[planState] };
  // the planner's tasks alone: a review note's task (and a split of one) is the engine's, appended after the plan was checked
  if (plan.tasks.filter((t) => !noteTasks.includes(t.n)).length > proc.limits.medium.tasks) return { kind: 'give-back-large', cause: 'over-tasks' };

  const tasks = byNumber(plan);
  const held = new Set(tasks.flatMap((t) => t.doneWhen));
  const missingLines = doneWhen.map(lineNo).filter((n) => !held.has(n)).sort((a, b) => a - b);
  const noFiles = tasks.filter((t) => t.files.length === 0).map((t) => t.n);
  if (missingLines.length || noFiles.length) return { kind: 'replan', missing: { doneWhen: missingLines, noFiles } };

  for (const task of tasks) {
    // each file in the comparison form paths.js matches in (canonicalPath): the door's no-write and scored-file rows match whole
    // strings, so './a', 'a//b' and 'a/./b' must reach them as the file git names. A form that names the root or leaves it is
    // refused fail-closed as a path no worker may write: no row of the door can be asked about it, and the planner's own file is named.
    const files = task.files.map(canonicalPath);
    const outside = files.findIndex((f) => f === '.' || !isRepoRelative(f));
    if (outside !== -1) return { kind: 'give-back-path', task: task.n, file: task.files[outside], reason: 'no-write-path', words: REASON_WORDS['no-write-path'] };
    const hit = pathReason(files, { card, release });
    if (hit === null) continue;
    if (REASON_WORDS[hit.reason] === undefined) throw refuse(hit.reason);
    return { kind: 'give-back-path', task: task.n, file: hit.path, reason: hit.reason, words: REASON_WORDS[hit.reason] };
  }

  for (const task of tasks) {
    for (const need of task.needs) {
      if (!NEEDS_WORDS.includes(need.word)) throw refuse(need.word);
      if (need.word === NEED_OTHER) continue;
      if (need.word === NEED_GITHUB && need.doneWhen.length === 0) continue;
      return { kind: 'give-back-need', task: task.n, word: need.word, words: need.words };
    }
  }

  const split = tasks.filter((t) => !sizeOfTask(t, plan).fits).map((t) => t.n);
  return split.length ? { kind: 'split', tasks: split } : { kind: 'passed' };
}

// The parts of one task's build visit (build.task, medium route). The shared part first: the conventions its files fall under,
// the item's body, then the plan (last, storyboard walk 1); then the task's own part: the task and each file it names
// (0 characters for a file the working copy does not hold). A key file too large to send whole is sized as its outline
// (keyFileEntry, #7198), as taskInput sends it. Each part is sized as its bare text, with no heading,
// separator or handoff card, so near the limit this is a little under taskInput's own size, which is checked before any launch.
function taskVisitParts({ proc, plan, task, issue, card, workDir }) {
  const textLength = (t) => (t === null ? 0 : t.length);
  const conventions = keyFileTexts(workDir, conventionsFor(task.files, card.conventions).map((c) => c.read));
  const head = [
    ...conventions.map((c) => ({ kind: 'convention', chars: textLength(c.text) })),
    { kind: 'issue', chars: issue.length },
    { kind: 'plan', chars: JSON.stringify(plan).length },
    { kind: 'task', chars: JSON.stringify(task).length },
  ];
  const limits = proc.limits.medium;
  const keyParts = keyFileTexts(workDir, task.files).map((f) => ({ kind: 'key-file', chars: f.text === null ? 0 : keyFileEntry({ limits, path: f.path, text: f.text }).body.length }));
  return [...head, ...keyParts];
}

// -> (task, plan) => sizeVisit's { tokens, byPart, holds, may, fits } for that task's build visit: checkPlan's sizeOfTask.
const sizeOfTaskFor = ({ proc, issue, card, workDir }) => (task, plan) =>
  sizeVisit({ proc, route: 'medium', step: 'build.task', parts: taskVisitParts({ proc, plan, task, issue, card, workDir }) });

// A replan verdict's material and plan end, for run-item's planCheckPhase and the replay harness alike: `text` is what the
// last plan missed (each done-when line no task holds, then each task that names no file), kept within plan.write's `missing`
// material limit (the process data's): lines are named while they fit, then one line says how many more; `end` is the plan
// end the replan uses. -> { text, end }
function replanOf(missing, proc) {
  const limit = planStep(proc).material.missing;
  const lines = [
    ...missing.doneWhen.map((n) => `The last plan left done-when line ${n} to no task.`),
    ...missing.noFiles.map((n) => `Task ${n} names no files.`),
  ];
  let text = lines.join('\n');
  for (let k = lines.length - 1; text.length > limit && k >= 0; k -= 1) text = [...lines.slice(0, k), `And ${lines.length - k} more.`].join('\n');
  return { text, end: { outcome: 'ended', reason: 'replan', card: 'invalid' } };
}

const atPlanWrite = (cp) => cp.last.station === STEPS.PLAN_WRITE.station && cp.last.step === STEPS.PLAN_WRITE.step;

// The split of task `n` begins (plan · split, try 0): one move, with `event` when the caller has one (the plan check's
// finished event), else the checkpoint alone. The plan visit's ends are kept on `planEnds` while the split runs (from `ends`
// when the item comes straight from plan · write, else the ones already kept), so a replan after it counts them. `splitFrom`
// is the sha256 of the plan being split (left out when no plan.json can be read): a restart that finds plan.json changed knows the split passed and only its closing
// move was lost (run-item.js recoverRestart), and never splits the changed plan again.
function startSplit(s, cp, n, { event } = {}) {
  const patch = {
    last: { ...STEPS.PLAN_SPLIT, try: 0 }, ends: [], splitting: n, splitFrom: planSha(s.itemDir) || undefined, planEnds: atPlanWrite(cp) ? cp.ends : cp.planEnds,
    restarts: without(cp.restarts, [`${STEPS.PLAN_SPLIT.station}.${STEPS.PLAN_SPLIT.step}`, 'silences']),
  };
  return event ? mv(s, patch, event) : put(s, patch);
}

// A split asked for task `n` (One task a visit, at Build): none left is a give-back-large verdict, with no move and no
// launch, which the caller words with largeWords('no-split-left', proc, 'build' or 'plan', by what asked the split); else the split begins. -> verdict | null
function splitTask(s, cp, n) {
  if (noSplitLeft(cp.splits, s.proc)) return { kind: 'give-back-large', cause: 'no-split-left' };
  startSplit(s, cp, n);
  return null;
}

module.exports = { checkPlan, givingBack, noSplitLeft, largeWords, splitWords, LARGE_CAUSES, taskVisitParts, sizeOfTaskFor, replanOf, PLAN_STATES, startSplit, splitTask };
