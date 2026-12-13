'use strict';
// The plan station's material (#7021): the done-when lines read from the item, the planner's visit as text and as
// parts to size, its reply read as a plan, and the plan kept in the item's folder as plan.json. Pure but for the key
// files read from the working copy and the two file calls at the end. Its callers are the engine's plan phase
// (run-item.js) and the replay harness, which build the visit the same way.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { findSection, fencedLineMask } = require('../markdown-blocks');
const { checkLimits, fillBrief } = require('./worker-material');
const { sizeVisit } = require('./visit-size');
const { workerSteps, validatePlan, PLAN_TITLE_MAX, PLAN_WORDS_MAX, STEPS } = require('./shapes');
const { readObject, writeObject, named, readCheckpoint, writeCheckpoint, bump } = require('./checkpoint');
const { launchWorker } = require('./worker');
const { setup } = require('./worker-material');
const { replyText } = require('./review');
const judgeTry = require('./judge-try');
const { redactOrWithhold, WITHHELD_TEXT } = require('../walkthrough/redact');
const { resolveWithin } = require('../path-guard');

const PLAN_STEP = `${STEPS.PLAN_WRITE.station}.${STEPS.PLAN_WRITE.step}`; // 'plan.write'
const CANNOT_SHOW = 'a text that cannot be shown';
const ROUTE = 'medium';

// The list items of the item's `## Acceptance Criteria`, in order, numbered from 1; a `[ ] ` or `[x] ` prefix is dropped.
// A line inside a fenced code block never counts. Only an item indented 0 to 3 spaces counts: one indented 4 or more is detail of the item above it, or code.
function doneWhenLines(body) {
  const section = findSection(body, 'Acceptance Criteria');
  if (section === null) return [];
  const out = [];
  const lines = section.split('\n');
  const fenced = fencedLineMask(lines);
  for (const [i, line] of lines.entries()) {
    if (fenced[i]) continue;
    const m = /^ {0,3}(?:[-*+]|\d+[.)])(?:[ \t]+(.*))?$/.exec(line);
    if (m === null) continue;
    out.push({ n: out.length + 1, text: (m[1] ?? '').replace(/^\[[ xX]\](?:[ \t]+|$)/, '').trim() });
  }
  return out;
}

// -> { path, text } for each path; text is null for a path the working copy does not hold: absent, not a regular file,
// absolute, with a `..` segment, or one whose real path is outside the working copy (a link out of it).
function keyFileTexts(workDir, paths) {
  return paths.map((p) => ({ path: p, text: held(workDir, p) }));
}
function held(workDir, p) {
  if (typeof p !== 'string' || p === '' || path.isAbsolute(p) || /^[\\/]|^[A-Za-z]:/.test(p) || p.split(/[\\/]/).includes('..')) return null;
  try {
    const real = resolveWithin(path.join(workDir, p), workDir);
    if (real === null || !fs.statSync(real).isFile()) return null;
    return fs.readFileSync(real, 'utf8');
  } catch {
    return null;
  }
}

const planStep = (proc) => {
  const step = workerSteps(proc).get(PLAN_STEP);
  if (step === undefined) throw new Error(`the process has no ${PLAN_STEP} worker step`);
  return step;
};

// The planner's visit: -> { text, parts: [{ kind, chars, name? }], sha256 }. `issue` is the body, `keyFiles` is keyFileTexts'
// output, `conventions` is admit.json's [{ read, text }]. A convention over its limit refuses the visit; the issue and the key
// files are not refused here, the visit's size says whether they fit.
function planInput({ proc, brief, issue, doneWhen, keyFiles, conventions }) {
  const step = planStep(proc);
  const verdict = checkLimits({ convention: conventions }, step.material);
  if (!verdict.ok) {
    const o = verdict.over[0];
    throw new Error(`${o.kind} is ${o.size} characters; the limit is ${o.limit}`);
  }
  const head = fillBrief(brief, { turns: step.turns, tasks: proc.limits[ROUTE].tasks }).trimEnd();
  const doneWhenText = doneWhen.map((d) => `${d.n}. ${d.text}`).join('\n');
  const heldFiles = keyFiles.filter((k) => k.text !== null);
  const missing = keyFiles.filter((k) => k.text === null).map((k) => k.path);
  const sections = [head, `## The item\n${issue}`, `## Done-when lines\n${doneWhenText}`];
  const parts = [{ kind: 'brief', chars: head.length }, { kind: 'issue', chars: issue.length }, { kind: 'done-when', chars: doneWhenText.length }];
  if (keyFiles.length > 0) {
    const lines = heldFiles.map((k) => `#### ${k.path}\n${k.text}`);
    if (missing.length > 0) lines.push(`Not in the working copy: ${missing.join(', ')}`);
    sections.push(`## Key files\n${lines.join('\n\n')}`);
    for (const k of heldFiles) parts.push({ kind: 'key-file', name: k.path, chars: k.text.length });
  }
  if (conventions.length > 0) {
    sections.push(`## Conventions\n${conventions.map((c) => `#### ${c.read}\n${c.text}`).join('\n\n')}`);
    parts.push({ kind: 'convention', chars: conventions.reduce((n, c) => n + c.text.length, 0) });
  }
  const text = sections.join('\n\n');
  return { text, parts, sha256: crypto.createHash('sha256').update(text).digest('hex') };
}

// -> { fits, size } with `size` as the checkpoint's planSize: tokens, what the visit may be, and each part's tokens, a
// part that has a name carrying it, so a hold or a give-back can name the large part.
function sizePlanVisit({ proc, parts }) {
  const r = sizeVisit({ proc, route: ROUTE, step: PLAN_STEP, parts });
  return {
    fits: r.fits,
    size: { tokens: r.tokens, may: r.may, parts: r.byPart.map((p, i) => (parts[i].name === undefined ? p : { kind: p.kind, name: parts[i].name, tokens: p.tokens })) },
  };
}

// The planner's reply is the plan as bare JSON, nothing around it. Never refuses on the task count: that is the Plan check's.
function parsePlan(text, { doneWhen, limits }) {
  let plan;
  try {
    plan = JSON.parse(String(text).trim());
  } catch (err) {
    return { ok: false, why: err.message };
  }
  const v = validatePlan(plan, { doneWhenCount: doneWhen.length, planLimit: limits[ROUTE].plan });
  return v.ok ? { ok: true, plan } : { ok: false, why: v.errors.join('; ') };
}

// A copy of the plan whose titles and needs' words (the planner's own text, which leaves the machine on an event or a
// comment) pass the path scrub, then redactOrWithhold, then a cut to the shape's maximum. `files` and `tests` stay as written.
function scrubPlan(plan, scrub) {
  const clean = (t, max) => {
    const r = redactOrWithhold(scrub(t));
    return r.text === WITHHELD_TEXT ? CANNOT_SHOW : r.text.slice(0, max);
  };
  const copy = JSON.parse(JSON.stringify(plan));
  for (const task of copy.tasks) {
    task.title = clean(task.title, PLAN_TITLE_MAX);
    for (const need of task.needs) need.words = clean(need.words, PLAN_WORDS_MAX);
  }
  return copy;
}

const writePlan = (itemDir, plan) => writeObject(itemDir, 'plan.json', plan);

// -> the plan, or null when the item has none; a file that is there and is not a valid plan is a CheckpointError.
function readPlan(itemDir, { doneWhenCount, planLimit }) {
  const plan = readObject(itemDir, 'plan.json');
  if (plan === null) return null;
  const v = validatePlan(plan, { doneWhenCount, planLimit });
  if (!v.ok) throw named('CHECKPOINT_INVALID', `plan.json is invalid: ${v.errors.join('; ')}`);
  return plan;
}

// The planner's read-only launch (#7021), review.js's runReview for the plan.write step: Read, Grep and Glob only, no test
// command. `input` is planInput's text. `starts` is written to disk before the launch, so a name `plan-{number}-{starts}`
// is never used twice. A reply is read only from a worker that ended.
// ctx: as runReview's, less card. -> { outcome, reason, detail, block, reply, outputFile, tallyFile, name, starts, try }
//    | { setupFault: true, detail }
async function runPlan({ ctx, try: tryNo, input, doneWhen, signal }) {
  const step = planStep(ctx.proc);
  const { itemDir, workDir } = ctx;
  let launch;
  let starts;
  let name;
  try {
    const onDisk = readCheckpoint(itemDir);
    if (onDisk === null) return setup('there is no checkpoint on disk; the engine writes it before a plan launch');
    starts = (onDisk.starts || 0) + 1;
    writeCheckpoint(itemDir, bump(onDisk, { starts }), ctx.now);
    name = `plan-${ctx.number}-${starts}`;
    const opts = {
      step, worker: ctx.proc.worker, input, model: ctx.model, account: ctx.account, name,
      workingCopy: workDir, outDir: ctx.outDir || itemDir, settingsDir: ctx.settingsDir, readPaths: ctx.readPaths || [],
      testCommand: null, signal,
      ...(ctx.effort !== undefined ? { effort: ctx.effort } : {}),
      ...(ctx.platform !== undefined ? { platform: ctx.platform } : {}),
      ...(ctx.env !== undefined ? { env: ctx.env } : {}),
      ...(ctx.bin !== undefined ? { bin: ctx.bin } : {}),
    };
    launch = await (ctx.launchWorker || launchWorker)(opts, ctx.deps);
  } catch (err) {
    return setup(err && (err.message || err.code) ? String(err.message || err.code).split('\n')[0] : String(err), err && err.code ? { code: err.code } : {});
  }
  const reply = launch.outcome === 'ended' ? parsePlan(replyText(launch.outputFile), { doneWhen, limits: ctx.proc.limits }) : null;
  return {
    outcome: launch.outcome, reason: launch.reason, detail: launch.detail || null, block: launch.block, reply,
    outputFile: launch.outputFile, tallyFile: launch.tallyFile, name, starts, try: tryNo,
    ...(launch.authFailed ? { authFailed: launch.authFailed } : {}),
  };
}

// What a plan try's end was, the one decision both callers use. -> { early } (a fault or a stop: launchEnd's), { ceiling: true }
// (final, never another try), { passed: true, plan }, or { entry } in the shape tries.familyOf reads: a dead or silent worker
// keeps the launcher's reason (card none, or null for silence), an ended worker whose reply failed has card 'invalid'.
function planEnd(r) {
  const early = judgeTry.launchEnd(r);
  if (early !== null) return { early };
  if (r.outcome === 'ceiling') return { ceiling: true };
  if (r.outcome === 'interrupted') return { entry: { outcome: 'interrupted', reason: 'silence', card: null } };
  if (r.outcome === 'died') return { entry: { outcome: 'died', reason: r.reason, card: 'none' } };
  if (r.reply && r.reply.ok) return { passed: true, plan: r.reply.plan };
  return { entry: { outcome: 'ended', reason: null, card: 'invalid' } };
}

module.exports = { runPlan, planEnd, PLAN_STEP, CANNOT_SHOW, doneWhenLines, keyFileTexts, planInput, sizePlanVisit, parsePlan, scrubPlan, writePlan, readPlan };
