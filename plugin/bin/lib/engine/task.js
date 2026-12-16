'use strict';
// One task of a checked plan a visit (#7023): the task worker's input, its size and its launch. Pure but for runTask.
//
// The input is a shared part, the same bytes for every task of the item, then the task's own part. The shared part is
// the filled brief (build.briefHead: the brief, the needs fragment, the convention map), then `## Conventions` (admit's
// documents, as kept in admit.json, in their stored order: fixed for the run, never recomputed from the plan), then
// `## The item` (the issue), then `## The plan` with the text of plan.json as it is on disk (never re-stringified) last,
// so a changed plan (a split, a note's task) changes only the end of the shared part. Build it once per item and reuse it.
//
// The task's own part, in this order: `## Your task` (its plan entry), `## Task so far` (the handoff card of its earlier
// try or trip, empty when none), then failing-output, note, limit-note, earlier-try and finding when present, then the
// task's own convention documents beyond admit's, then one key-file section per file of the task, in the plan's order.
// So on a trip back the failing output and the card come before any file.
//
// Limits are build.task's. A key file is not limited: it is sized (sizeTaskVisit), and a visit that does not fit is split,
// as plan.js sizes the planner's key files rather than refusing them. A key file too large to send whole goes as a list line
// (its path and size) under `### Key files listed by path and size`, last of the key-file sections; the files chosen for listing are the largest, since files go whole smallest first, and the list lines
// keep the plan's file order (fitKeyFiles, #7195). The card is the handoff card, bounded where it is read.
const { briefHead, launchVisit, interruptedResult } = require('./build');
const { checkLimits, materialSections, isEmpty } = require('./worker-material');
const { sizeVisit, keyFileLines, fitKeyFiles } = require('./visit-size');
const { workerSteps, STEPS } = require('./shapes');
const { printable } = require('./files');

const TASK_STEP = `${STEPS.TASK.station}.${STEPS.TASK.step}`; // 'build.task'
const ROUTE = 'medium';
const MATERIAL_ORDER = Object.freeze(['failing-output', 'note', 'limit-note', 'earlier-try', 'finding', 'convention']);
const NOT_THERE = '(not in the working copy)';
// The code of taskInput's throw when the task's own plan entry is over build.task's `task` limit: a visit that cannot be
// sent, which the engine (run-item.js taskPhase) and the replay harness split as one that does not fit (#7023).
const TASK_OVER = 'TASK_OVER';

function taskStep(proc) {
  const step = workerSteps(proc).get(TASK_STEP);
  if (!step) throw new Error(`the process data has no ${TASK_STEP} worker step`);
  return step;
}

// -> the shared part, ending in the plan's text and exactly one blank line.
function sharedPart({ proc, brief, projectCard, needs, conventions, issue, planText }) {
  const head = briefHead({ proc, step: taskStep(proc), brief, projectCard, needs });
  const docs = Array.isArray(conventions) ? conventions : [];
  const parts = [head];
  if (docs.length > 0) parts.push(`## Conventions\n${docs.map((d) => `#### ${printable(d.read)}\n${d.text}`).join('\n\n')}`);
  parts.push(`## The item\n${issue}`, `## The plan\n${planText}`);
  return `${parts.join('\n\n')}\n\n`;
}

// -> { text, sizes: { shared, task, card, material: { kind: size }, total }, parts: [{ kind, chars }] } for sizeVisit, the
// chars of the parts adding up to the text's length. The brief is in `shared`. Throws when a kind that is not cut is over build.task's limit;
// the task's own entry over its limit throws with code TASK_OVER.
function taskInput({ proc, shared, task, material = {} }) {
  const step = taskStep(proc);
  const { card, 'key-file': keyFiles, ...rest } = material;
  const entry = JSON.stringify(task);
  const verdict = checkLimits({ ...rest, task: entry }, step.material);
  if (!verdict.ok) {
    const o = verdict.over[0];
    const err = new Error(`${o.kind} is ${o.size} characters; the limit is ${o.limit}`);
    if (o.kind === 'task') err.code = TASK_OVER;
    throw err;
  }
  const slot = String(card === undefined || card === null ? '' : card);
  const pieces = [{ kind: 'task', text: `## Your task\n${entry}` }, { kind: 'card', text: `## Task so far\n${slot}` }];
  const sizes = { shared: shared.length, task: entry.length, card: slot.length, material: {} };
  for (const kind of MATERIAL_ORDER) {
    if (isEmpty(rest[kind])) continue;
    const { sections, sizes: got } = materialSections({ limits: { [kind]: step.material[kind] }, material: { [kind]: rest[kind] } });
    pieces.push({ kind, text: sections[0] });
    sizes.material[kind] = got[kind];
  }
  const held = new Map((Array.isArray(keyFiles) ? keyFiles : []).map((f) => [f.path, f.text]));
  const entries = (Array.isArray(task.files) ? task.files : []).map((file) => {
    const text = held.get(file);
    return typeof text === 'string' ? { path: file, chars: text.length, text } : { path: file, chars: null, text: NOT_THERE };
  });
  // the key-file pieces for a choice of listed entries: a section per file not listed, in the plan's order, then the list
  const keyPieces = (listed) => {
    const out = entries.filter((e) => !listed.includes(e)).map((e) => ({ kind: 'key-file', text: `### key-file ${printable(e.path)}\n${e.text}`, body: e.text.length }));
    if (listed.length > 0) {
      const lines = keyFileLines(listed.map((e) => ({ path: printable(e.path), chars: e.chars })));
      out.push({ kind: 'key-file-list', text: `### Key files listed by path and size\n${lines}`, body: lines.length });
    }
    return out;
  };
  // each piece is followed by a blank line but the last, which ends the text with one newline (the pieces before the key files carry their blank line in the fixed parts)
  const sepSized = (ps) => ps.map((p, i) => ({ kind: p.kind, chars: p.text.length + (i === ps.length - 1 ? 1 : 2) }));
  const { listed } = fitKeyFiles({
    proc, route: ROUTE, step: TASK_STEP,
    parts: [{ kind: 'shared', chars: shared.length }, ...pieces.map((p) => ({ kind: p.kind, chars: p.text.length + 2 }))],
    files: entries.filter((e) => e.chars !== null),
    piecesOf: (whole, listedNow) => sepSized(keyPieces(listedNow)),
  });
  const keyed = keyPieces(listed);
  for (const k of keyed) {
    pieces.push({ kind: k.kind, text: k.text });
    sizes.material[k.kind] = (sizes.material[k.kind] || 0) + k.body;
  }
  sizes.total = sizes.shared + sizes.task + sizes.card + Object.values(sizes.material).reduce((a, b) => a + b, 0);
  const own = pieces.map((p, i) => ({ kind: p.kind, text: `${p.text}${i === pieces.length - 1 ? '\n' : '\n\n'}` }));
  const parts = [{ kind: 'shared', chars: shared.length }, ...own.map((p) => ({ kind: p.kind, chars: p.text.length }))];
  return { text: shared + own.map((p) => p.text).join(''), sizes, parts };
}

const sizeTaskVisit = ({ proc, input }) => sizeVisit({ proc, route: ROUTE, step: TASK_STEP, parts: input.parts });

// One task visit's launch: build.runBuild's launch (the card file, the start counted, the launcher, the card kept) with
// build.task's step, the input taskInput made, and the worker named task-{item}-{task}-{starts} from the start it counts,
// so the name never disagrees with the counter. ctx is runBuild's (ctx.number the item); `task` the task's number.
// -> runBuild's result.
async function runTask({ ctx, input, task, signal }) {
  if (signal && signal.aborted) return interruptedResult(signal, undefined);
  return launchVisit({ ctx, step: taskStep(ctx.proc), tryNo: undefined, signal, inputOf: () => input.text, nameOf: (starts) => `task-${ctx.number}-${task}-${starts}` });
}

module.exports = { taskStep, sharedPart, taskInput, sizeTaskVisit, runTask, TASK_OVER };
