'use strict';
// The engine's Review step (#6385): the reviewer's input and its read-only launch. The reviewer gets the tools Read,
// Grep and Glob only, no test command and no Bash rule, so it cannot change a file or run anything.
//
// The input, in this order: the brief (plugin/engine/briefs/review.md, {turns} filled), the card (the issue number and
// title when there is none), then the material by kind: diff, finding, earlier-try. The earlier try is cut to its last
// characters; a diff or a finding over its limit refuses the visit (the caller holds the item before it gets here).
//
// runReview writes the checkpoint's `starts` counter to disk before each launch, so a name `review-{n}-{starts}` is
// never used twice. A reply is read only from a worker that ended.
const fs = require('node:fs');
const path = require('node:path');
const checkpoint = require('./checkpoint');
const findings = require('./findings');
const { launchWorker } = require('./worker');
const { workerSteps, BRIEFS_DIR } = require('./shapes');
const { checkLimits, fillBrief, materialSections, setup } = require('./worker-material');

// The code of the error reviewInput throws for a material kind over its limit, which review-read.js tells from any other failure.
const REVIEW_MATERIAL_OVER = 'REVIEW_MATERIAL_OVER';

function readStep(proc) {
  const step = workerSteps(proc).get('review.read');
  if (!step) throw new Error('the process data has no review.read worker step');
  return step;
}

// The material limits of a read. A small read's are the step's own. A medium read's diff is not checked (the caller sized it) and a
// `plan` kind is checked against limits.medium.plan; its sections go diff, plan, finding, earlier-try.
function limitsFor(proc, step, route) {
  if (route !== 'medium') return step.material;
  const plan = proc.limits && proc.limits.medium && proc.limits.medium.plan;
  if (!Number.isInteger(plan)) throw new Error('the process data has no limits.medium.plan; a medium read cannot check its plan');
  // The key order here is the section order (diff, plan, then the step's own); plan and diff never come from the step.
  const { diff, plan: stepPlan, ...rest } = step.material;
  return { diff: Infinity, plan, ...rest };
}

// -> { text, sizes: { brief, card, material: { kind: size }, total } }. Throws when a kind that is not cut is over its limit (code
// REVIEW_MATERIAL_OVER, so a caller can tell it from any other failure).
function reviewInput({ proc, brief, card, material = {}, route = 'small' }) {
  const step = readStep(proc);
  const limits = limitsFor(proc, step, route);
  const verdict = checkLimits(material, limits);
  if (!verdict.ok) {
    const o = verdict.over[0];
    throw Object.assign(new Error(`${o.kind} is ${o.size} characters; the limit is ${o.limit}`), { code: REVIEW_MATERIAL_OVER });
  }
  const head = fillBrief(brief, { turns: step.turns }).trimEnd();
  const slot = String(card === undefined || card === null ? '' : card);
  const parts = [head, `## Task so far\n${slot}`];
  const sizes = { brief: head.length, card: slot.length, material: {} };
  const { sections, sizes: kindSizes } = materialSections({ limits, material });
  Object.assign(sizes.material, kindSizes);
  if (sections.length) parts.push(`## Material\n${sections.join('\n\n')}`);
  sizes.total = sizes.brief + sizes.card + Object.values(sizes.material).reduce((a, b) => a + b, 0);
  return { text: `${parts.join('\n\n')}\n`, sizes };
}

// The `result` string of the last `result` line of a stream-json output file; null when there is none or it cannot be read.
function replyText(outputFile) {
  let text;
  try { text = fs.readFileSync(outputFile, 'utf8'); } catch { return null; }
  let out = null;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj && typeof obj === 'object' && obj.type === 'result') out = typeof obj.result === 'string' ? obj.result : null;
  }
  return out;
}

// The read-only launch both read-only steps share (Review's reviewer, the plan station's planner): the checkpoint read (none is a
// setup fault), `starts` written to disk before the launch so a name `{prefix}-{number}-{starts}` is never used twice, the launch with
// Read, Grep and Glob and no test command, and any throw as a setup fault. `input` is the text, or a function of no arguments that
// returns it (called after the checkpoint read, inside the guard). `ctx` is as runReview's. `label` (default `prefix`) only
// words the no-checkpoint setup fault ("before a {label} launch"); `prefix` sets the launch name.
// -> { launch, name, starts } | { setupFault: true, detail }
async function launchReadOnly({ ctx, step, prefix, label = prefix, input, signal }) {
  const { itemDir, workDir } = ctx;
  try {
    const onDisk = checkpoint.readCheckpoint(itemDir);
    if (onDisk === null) return setup(`there is no checkpoint on disk; the engine writes it before a ${label} launch`);
    const text = typeof input === 'function' ? input() : input;
    const starts = (onDisk.starts || 0) + 1;
    checkpoint.writeCheckpoint(itemDir, checkpoint.bump(onDisk, { starts }), ctx.now);
    const name = `${prefix}-${ctx.number}-${starts}`;
    const opts = {
      step, worker: ctx.proc.worker, input: text, model: ctx.model, account: ctx.account, name,
      workingCopy: workDir, outDir: ctx.outDir || itemDir, settingsDir: ctx.settingsDir, readPaths: ctx.readPaths || [],
      testCommand: null, signal,
      ...(ctx.effort !== undefined ? { effort: ctx.effort } : {}),
      ...(ctx.platform !== undefined ? { platform: ctx.platform } : {}),
      ...(ctx.env !== undefined ? { env: ctx.env } : {}),
      ...(ctx.bin !== undefined ? { bin: ctx.bin } : {}),
    };
    const launch = await (ctx.launchWorker || launchWorker)(opts, ctx.deps);
    return { launch, name, starts };
  } catch (err) {
    return setup(err && (err.message || err.code) ? String(err.message || err.code).split('\n')[0] : String(err), err && err.code ? { code: err.code } : {});
  }
}

// The result of a launch: the launcher's end and the reply read from it (null unless the worker ended).
function launchResult({ launch, name, starts, tryNo, reply }) {
  return {
    outcome: launch.outcome, reason: launch.reason, detail: launch.detail || null, block: launch.block, reply,
    outputFile: launch.outputFile, tallyFile: launch.tallyFile, name, starts, try: tryNo,
    ...(launch.authFailed ? { authFailed: launch.authFailed } : {}),
  };
}

// ctx: proc, itemDir, workDir, settingsDir, number, title, account, model, exec, github, card (a string, or null: the slot holds
//   `#{number} {title}`); optional effort, outDir (default itemDir), readPaths, brief, launchWorker and deps, platform, env, bin, now.
// -> { outcome, reason, detail, block, reply, outputFile, tallyFile, name, starts }
//    | { refused: kind[] } | { setupFault: true, detail }
// `reply` is parseReply's answer for a worker that ended, and null for any other outcome.
async function runReview({ ctx, try: tryNo, material = {}, openIds = [], signal, route = 'small' }) {
  const step = readStep(ctx.proc);
  const verdict = checkLimits(material, limitsFor(ctx.proc, step, route));
  if (!verdict.ok) return { refused: verdict.over.map((o) => o.kind) };
  const input = () => {
    const brief = ctx.brief !== undefined ? ctx.brief : fs.readFileSync(path.join(BRIEFS_DIR, `${step.brief}.md`), 'utf8');
    const card = ctx.card !== undefined && ctx.card !== null ? ctx.card : `#${ctx.number} ${ctx.title}`;
    return reviewInput({ proc: ctx.proc, brief, card, material, route }).text;
  };
  const r = await launchReadOnly({ ctx, step, prefix: 'review', label: 'Review', input, signal });
  if (r.setupFault) return r;
  const reply = r.launch.outcome === 'ended' ? findings.parseReply(replyText(r.launch.outputFile), { openIds }) : null;
  return launchResult({ ...r, tryNo, reply });
}

module.exports = { readStep, reviewInput, replyText, launchReadOnly, launchResult, runReview, REVIEW_MATERIAL_OVER };
