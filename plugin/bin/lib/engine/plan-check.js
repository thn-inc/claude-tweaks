'use strict';
// The plan check (#7022): after the planner visit writes plan.json and before any build visit, one verdict on the plan.
//  - checkPlan({ proc, plan, doneWhen, card, planState, pathReason, sizeOfTask, release }) is pure: it reads only its arguments
//    and calls only the two functions it is handed (pathReason, door.js's, and sizeOfTask, sizeOfTaskFor's below).
//  - Closed set: the verdict is exactly one of
//      { kind: 'passed' }
//      { kind: 'split', tasks }                                  tasks that do not fit a build visit, in number order
//      { kind: 'give-back-large', cause }                        cause: over-tasks | plan-ceiling | plan-too-large | no-split-left
//      { kind: 'give-back-path', task, file, reason, words }     reason: the door's code, words: door.REASON_WORDS[reason]
//      { kind: 'give-back-need', task, word, words }             a need no engine worker may meet
//      { kind: 'replan', missing: { doneWhen, noFiles } }        done-when lines no task holds, tasks that name no file
//    A plan state, a large cause, a door reason or a need word outside it is refused with a thrown Error, never given a verdict.
//  - startSplit(s, cp, n, { event }) and splitTask(s, cp, n): the moves that begin a split of task n (run-item.js's plan check,
//    and One task a visit's split at Build).
//  - Reading order (a contract): the first match decides. The plan state (too-large, ceiling); more tasks than the medium route's
//    limit; replan; per task in number order, the door's path reason; per task, then per need, a need other than `other` and
//    other than a `github` need no done-when line depends on; the size of every task; else passed.
const { NEEDS_WORDS, NEED_GITHUB, NEED_OTHER, validatePlan, STEPS } = require('./shapes');
const { sizeVisit } = require('./visit-size');
const { keyFileTexts, planStep } = require('./plan');
const { conventionsFor } = require('./paths');
const { REASON_WORDS } = require('./door');
const { mv, put } = require('./item-state');

const PLAN_STATES = Object.freeze(['written', 'ceiling', 'too-large']);
const LARGE_FOR_STATE = Object.freeze({ ceiling: 'plan-ceiling', 'too-large': 'plan-too-large' });

const LARGE_CAUSES = Object.freeze(['over-tasks', 'plan-ceiling', 'plan-too-large', 'no-split-left']);

const refuse = (state, by = 'checkPlan') => new Error(`${by}: ${state} is not a state the plan check knows; add it to the closed set`);

// The words a large give-back carries (LARGE_WORDS of the plan, rendered: the task limit is the process data's, never a frozen string). `where` names the station asking: no-split-left has a Plan sentence (the plan check's split
// with none left) and a Build sentence (One task a visit's splitTask after a build visit ended at the ceiling); the others are Plan's.
function largeWords(cause, proc, where = 'plan') {
  switch (cause) {
    case 'over-tasks': return `the plan needs more than ${proc.limits.medium.tasks} tasks`;
    case 'plan-ceiling': return 'the plan visit ended at the ceiling';
    case 'plan-too-large': return 'the plan visit is too large to start';
    case 'no-split-left':
      if (where === 'plan') return 'a task does not fit a visit and the planner has no split left';
      if (where === 'build') return 'a build visit ended at the ceiling and the planner has no split left';
      throw refuse(where, 'largeWords');
    default: throw refuse(cause, 'largeWords');
  }
}

const lineNo = (line) => (typeof line === 'number' ? line : line.n);
const byNumber = (plan) => [...plan.tasks].sort((a, b) => a.n - b.n);

function checkPlan({ proc, plan, doneWhen, card, planState, pathReason, sizeOfTask, release }) {
  // the plan's shape (tasks with files, doneWhen and needs arrays) is validated upstream, by validatePlan through readPlan
  if (!PLAN_STATES.includes(planState)) throw refuse(planState);
  if (planState !== 'written') return { kind: 'give-back-large', cause: LARGE_FOR_STATE[planState] };
  if (plan.tasks.length > proc.limits.medium.tasks) return { kind: 'give-back-large', cause: 'over-tasks' };

  const tasks = byNumber(plan);
  const held = new Set(tasks.flatMap((t) => t.doneWhen));
  const missingLines = doneWhen.map(lineNo).filter((n) => !held.has(n)).sort((a, b) => a - b);
  const noFiles = tasks.filter((t) => t.files.length === 0).map((t) => t.n);
  if (missingLines.length || noFiles.length) return { kind: 'replan', missing: { doneWhen: missingLines, noFiles } };

  for (const task of tasks) {
    const hit = pathReason(task.files, { card, release });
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
// (0 characters for a file the working copy does not hold).
function taskVisitParts({ plan, task, issue, card, workDir }) {
  const textLength = (t) => (t === null ? 0 : t.length);
  const conventions = keyFileTexts(workDir, conventionsFor(task.files, card.conventions).map((c) => c.read));
  return [
    ...conventions.map((c) => ({ kind: 'convention', chars: textLength(c.text) })),
    { kind: 'issue', chars: issue.length },
    { kind: 'plan', chars: JSON.stringify(plan).length },
    { kind: 'task', chars: JSON.stringify(task).length },
    ...keyFileTexts(workDir, task.files).map((f) => ({ kind: 'key-file', chars: textLength(f.text) })),
  ];
}

// -> (task, plan) => sizeVisit's { tokens, byPart, holds, may, fits } for that task's build visit: checkPlan's sizeOfTask.
const sizeOfTaskFor = ({ proc, issue, card, workDir }) => (task, plan) =>
  sizeVisit({ proc, route: 'medium', step: 'build.task', parts: taskVisitParts({ plan, task, issue, card, workDir }) });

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

// The split visit's reply (#7022): bare JSON { v: 1, tasks }, the tasks that replace task `n`, numbered from `n` up, their `after`
// in the changed plan's numbers. They are spliced in place of task `n`; a later task with old number m > n becomes m + k - 1, and in
// its `after` an x < n stays, x === n becomes every replacement number, x > n becomes x + k - 1. The whole changed plan is then
// validated. -> { ok: true, plan } | { ok: false, why }
function parseSplit(text, { plan, n, doneWhen, limits }) {
  let reply;
  try {
    reply = JSON.parse(String(text).trim());
  } catch (err) {
    return { ok: false, why: `the reply is not JSON: ${err.message}` };
  }
  if (reply === null || typeof reply !== 'object' || !Array.isArray(reply.tasks)) return { ok: false, why: 'the reply is not an object with a tasks list' };
  if (reply.tasks.length === 0) return { ok: false, why: 'the reply has no tasks: a split replaces the task with at least one' };
  const at = plan.tasks.findIndex((t) => t.n === n);
  if (at === -1) return { ok: false, why: `the plan has no task ${n} to split` };
  const k = reply.tasks.length;
  const replacement = Array.from({ length: k }, (_, i) => n + i);
  const moved = (x) => {
    if (x < n) return [x];
    return x === n ? replacement : [x + k - 1];
  };
  const later = plan.tasks.slice(at + 1).map((t) => ({ ...t, n: t.n + k - 1, after: t.after.flatMap(moved) }));
  const changed = { v: 1, tasks: [...plan.tasks.slice(0, at), ...reply.tasks, ...later] };
  const v = validatePlan(changed, { doneWhenCount: doneWhen.length, planLimit: limits.medium.plan });
  return v.ok ? { ok: true, plan: changed } : { ok: false, why: `the changed plan is not valid: ${v.errors.join('; ')}` };
}

const without = (obj, keys) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !keys.includes(k)));
const atPlanWrite = (cp) => cp.last.station === STEPS.PLAN_WRITE.station && cp.last.step === STEPS.PLAN_WRITE.step;

// The split of task `n` begins (plan · split, try 0): one move, with `event` when the caller has one (the plan check's
// finished event), else the checkpoint alone. The plan visit's ends are kept on `planEnds` while the split runs (from `ends`
// when the item comes straight from plan · write, else the ones already kept), so a replan after it counts them.
function startSplit(s, cp, n, { event } = {}) {
  const patch = {
    last: { ...STEPS.PLAN_SPLIT, try: 0 }, ends: [], splitting: n, planEnds: atPlanWrite(cp) ? cp.ends : cp.planEnds,
    restarts: without(cp.restarts, [`${STEPS.PLAN_SPLIT.station}.${STEPS.PLAN_SPLIT.step}`, 'silences']),
  };
  return event ? mv(s, patch, event) : put(s, patch);
}

// A split asked for task `n` (One task a visit, at Build): none left is a give-back-large verdict, with no move and no
// launch, which the caller words with largeWords('no-split-left', proc, 'build'); else the split begins. -> verdict | null
function splitTask(s, cp, n) {
  if ((cp.splits || 0) >= s.proc.limits.medium.splits) return { kind: 'give-back-large', cause: 'no-split-left' };
  startSplit(s, cp, n);
  return null;
}

module.exports = { checkPlan, parseSplit, largeWords, LARGE_CAUSES, taskVisitParts, sizeOfTaskFor, replanOf, PLAN_STATES, startSplit, splitTask };
