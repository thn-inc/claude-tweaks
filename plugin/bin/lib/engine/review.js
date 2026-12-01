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
const files = require('./files');
const checkpoint = require('./checkpoint');
const findings = require('./findings');
const { launchWorker } = require('./worker');
const { workerSteps, BRIEFS_DIR } = require('./shapes');
const { checkLimits } = require('./build');

const CUT_KINDS = Object.freeze(['earlier-try']);
const TOKEN = /\{([^{}]*)\}/g;

function readStep(proc) {
  const step = workerSteps(proc).get('review.read');
  if (!step) throw new Error('the process data has no review.read worker step');
  return step;
}

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const itemsOf = (v) => (Array.isArray(v) ? v : [v]);
const textOf = (item) => (item !== null && typeof item === 'object' ? String(item.text === undefined || item.text === null ? '' : item.text) : String(item));
const sizeOf = (v) => itemsOf(v).reduce((n, item) => n + textOf(item).length, 0);
const renderItem = (item) => (item !== null && typeof item === 'object' && typeof item.read === 'string' ? `#### ${files.printable(item.read)}\n${textOf(item)}` : textOf(item));

function fillBrief(brief, values) {
  const unknown = [...String(brief).matchAll(TOKEN)].map((m) => m[1]).find((k) => !Object.hasOwn(values, k));
  if (unknown !== undefined) throw new Error(`the brief holds an unknown {${unknown}}`);
  return String(brief).replace(TOKEN, (_, k) => String(values[k]));
}

// A cut kind as its last `limit` characters under a first line that says how many were cut.
function cutTail(kind, value, limit) {
  const text = itemsOf(value).map(textOf).join('\n\n');
  if (text.length <= limit) return { text, size: text.length };
  const tail = text.slice(-limit);
  return { text: `[${kind}: the first ${text.length - limit} characters are cut; the last ${limit} follow]\n${tail}`, size: tail.length };
}

// -> { text, sizes: { brief, card, material: { kind: size }, total } }. Throws when a kind that is not cut is over its limit.
function reviewInput({ proc, brief, card, material = {} }) {
  const step = readStep(proc);
  const verdict = checkLimits(material, step.material);
  if (!verdict.ok) {
    const o = verdict.over[0];
    throw new Error(`${o.kind} is ${o.size} characters; the limit is ${o.limit}`);
  }
  const head = fillBrief(brief, { turns: step.turns }).trimEnd();
  const slot = String(card === undefined || card === null ? '' : card);
  const parts = [head, `## Task so far\n${slot}`];
  const sizes = { brief: head.length, card: slot.length, material: {} };
  const sections = [];
  for (const kind of Object.keys(step.material)) {
    const value = material[kind];
    if (isEmpty(value)) continue;
    if (CUT_KINDS.includes(kind)) {
      const cut = cutTail(kind, value, step.material[kind]);
      sections.push(`### ${kind}\n${cut.text}`);
      sizes.material[kind] = cut.size;
    } else {
      sections.push(`### ${kind}\n${itemsOf(value).map(renderItem).join('\n\n')}`);
      sizes.material[kind] = sizeOf(value);
    }
  }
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

function setup(detail, extra = {}) { return { setupFault: true, detail: files.collapse(detail, 400), ...extra }; }

// ctx: proc, itemDir, workDir, settingsDir, number, title, account, model, exec, github, card (a string, or null: the slot holds
//   `#{number} {title}`); optional effort, outDir (default itemDir), readPaths, brief, launchWorker and deps, platform, env, bin, now.
// -> { outcome, reason, detail, block, reply, outputFile, tallyFile, name, starts }
//    | { refused: kind[] } | { setupFault: true, detail }
// `reply` is parseReply's answer for a worker that ended, and null for any other outcome.
async function runReview({ ctx, try: tryNo, material = {}, openIds = [], signal }) {
  const step = readStep(ctx.proc);
  const verdict = checkLimits(material, step.material);
  if (!verdict.ok) return { refused: verdict.over.map((o) => o.kind) };
  const { itemDir, workDir } = ctx;
  let launch;
  let starts;
  let name;
  try {
    const onDisk = checkpoint.readCheckpoint(itemDir);
    if (onDisk === null) return setup('there is no checkpoint on disk; the engine writes it before a Review launch');
    const brief = ctx.brief !== undefined ? ctx.brief : fs.readFileSync(path.join(BRIEFS_DIR, `${step.brief}.md`), 'utf8');
    const card = ctx.card !== undefined && ctx.card !== null ? ctx.card : `#${ctx.number} ${ctx.title}`;
    const { text } = reviewInput({ proc: ctx.proc, brief, card, material });
    starts = (onDisk.starts || 0) + 1;
    checkpoint.writeCheckpoint(itemDir, checkpoint.bump(onDisk, { starts }), ctx.now);
    name = `review-${ctx.number}-${starts}`;
    const opts = {
      step, worker: ctx.proc.worker, input: text, model: ctx.model, account: ctx.account, name,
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
  const reply = launch.outcome === 'ended' ? findings.parseReply(replyText(launch.outputFile), { openIds }) : null;
  return {
    outcome: launch.outcome, reason: launch.reason, detail: launch.detail || null, block: launch.block, reply,
    outputFile: launch.outputFile, tallyFile: launch.tallyFile, name, starts, try: tryNo,
  };
}

module.exports = { readStep, reviewInput, replyText, runReview };
