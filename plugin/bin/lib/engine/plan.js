'use strict';
// The plan station's material (#7021): the done-when lines read from the item, the planner's visit as text and as
// parts to size, its reply read as a plan, and the plan kept in the item's folder as plan.json. Pure but for the key
// files read from the working copy and the two file calls at the end. Its callers are the engine's plan phase
// (run-item.js) and the replay harness, which build the visit the same way.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { findSection, fencedLineMask } = require('../markdown-blocks');
const { checkLimits, fillBrief, itemsOf, isEmpty, renderItem } = require('./worker-material');
const { sizeVisit, keyFileLines, keyFileEntry, PLAN_HEADINGS } = require('./visit-size');
const { workerSteps, validatePlan, isRepoRelative, PLAN_TITLE_MAX, PLAN_WORDS_MAX, STEPS, BRIEFS_DIR } = require('./shapes');
const { readObject, writeObject, named } = require('./checkpoint');
const { replyText, launchReadOnly, launchResult } = require('./review');
const judgeTry = require('./judge-try');
const { redactOrWithhold, WITHHELD_TEXT } = require('../walkthrough/redact');
const { resolveWithin } = require('../path-guard');

const PLAN_STEP = `${STEPS.PLAN_WRITE.station}.${STEPS.PLAN_WRITE.step}`; // 'plan.write'
const SPLIT_STEP = `${STEPS.PLAN_SPLIT.station}.${STEPS.PLAN_SPLIT.step}`; // 'plan.split'
const CANNOT_SHOW = 'a text that cannot be shown';
const ROUTE = 'medium';
// The code of planInput's refusal of a material kind over its limit: the one throw a caller makes a setup wait (any other is a fault)
const PLAN_MATERIAL_OVER = 'PLAN_MATERIAL_OVER';
// The most of a refused reply's reasons a retry visit carries
const PLAN_REFUSED_MAX = 2000;
// The last part of a retry visit: why the planner's last reply was refused, or nothing when there is no reason to carry
const refusedPieces = (refused) => (typeof refused === 'string' && refused !== '' ? [{ kind: 'refused', text: `\n\n## Why your last reply was refused\n${refused}` }] : []);

// The list items of the item's `## Acceptance Criteria`, in order, numbered from 1; a `[ ] ` or `[x] ` prefix is dropped.
// A line inside a fenced code block never counts. Only an item indented 0 to 3 spaces counts: one indented 4 or more is
// detail of the item above it, or code. A list item indented at or past the content column of the item above it is a
// sub-bullet, detail of that item, never a line of its own. A criterion that wraps keeps its whole text: each line that
// goes on its paragraph (no blank line, fence, list item, thematic break or setext underline between) is joined to it with
// one space (a break or underline is three or more of one marker character: a one- or two-character `=` or `-` line stays
// joined, as on base, and a lone `-` reads as an empty list item); a heading ends the item too, since findSection stops only at an unindented, non-empty heading and an indented
// (1 to 3 spaces) or empty one stays in the section.
function doneWhenLines(body) {
  const section = findSection(body, 'Acceptance Criteria');
  if (section === null) return [];
  const out = [];
  const lines = section.split('\n');
  const fenced = fencedLineMask(lines);
  let item = null; // the top-level item being read: { entry, col }, col being where its text starts
  let open = false; // whether the next plain line goes on that item's first paragraph
  for (const [i, line] of lines.entries()) {
    if (fenced[i] || line.trim() === '') { open = false; continue; }
    const indent = line.length - line.trimStart().length;
    // a thematic break or a setext underline (three or more of one marker) ends the item: never wrapped text, never a list item
    if (/^ {0,3}([-*_=])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) { item = null; open = false; continue; }
    // a heading ends the item: findSection stops only at an unindented, non-empty one, so an indented or empty heading is here
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) { item = null; open = false; continue; }
    const m = /^( *)([-*+]|\d+[.)])(?:([ \t]+)(.*))?$/.exec(line);
    if (m !== null) {
      open = false;
      if (item !== null && indent >= item.col) continue; // a sub-bullet of the item
      if (indent > 3) continue;
      const entry = { n: out.length + 1, text: (m[4] ?? '').replace(/^\[[ xX]\](?:[ \t]+|$)/, '').trim() };
      out.push(entry);
      item = { entry, col: indent + m[2].length + (m[3] === undefined ? 1 : m[3].length) };
      open = true;
      continue;
    }
    if (item === null) continue;
    if (open) item.entry.text = `${item.entry.text} ${line.trim()}`.trim();
    else if (indent < item.col) item = null; // a paragraph outside the list ends it
  }
  return out;
}

// -> { path, text } for each path; text is null for a path the working copy does not hold: absent, not a regular file,
// absolute, with a `..` segment, or one whose real path is outside the working copy (a link out of it).
function keyFileTexts(workDir, paths) {
  return paths.map((p) => ({ path: p, text: held(workDir, p) }));
}
function held(workDir, p) {
  if (!isRepoRelative(p) || path.isAbsolute(p)) return null; // the plan's own files rule (shapes.js), and this platform's absolute form
  try {
    const real = resolveWithin(path.join(workDir, p), workDir);
    if (real === null || !fs.statSync(real).isFile()) return null;
    return fs.readFileSync(real, 'utf8');
  } catch {
    return null;
  }
}

const stepOf = (proc, key) => {
  const step = workerSteps(proc).get(key);
  if (step === undefined) throw new Error(`the process has no ${key} worker step`);
  return step;
};
const planStep = (proc) => stepOf(proc, PLAN_STEP);
const splitStep = (proc) => stepOf(proc, SPLIT_STEP);

// The plan brief filled with the limits a reply is refused for, as planInput and splitInput both send it.
const filledBrief = (proc, step, brief) => fillBrief(brief, { turns: step.turns, tasks: proc.limits[ROUTE].tasks, titleMax: PLAN_TITLE_MAX, wordsMax: PLAN_WORDS_MAX, planChars: proc.limits[ROUTE].plan }).trimEnd();

// The pieces of the key-files section: a part per held file, its text whole or, when large, an outline (keyFileEntry, #7198),
// then one nameless part for the paths the working copy does not hold.
function keyFilePieces(keyFiles, limits) {
  if (keyFiles.length === 0) return [];
  const heldFiles = keyFiles.filter((k) => k.text !== null);
  const missing = keyFiles.filter((k) => k.text === null).map((k) => k.path);
  const files = heldFiles.map((k) => ({ kind: 'key-file', name: k.path, text: `#### ${k.path}\n${keyFileEntry({ limits, path: k.path, text: k.text }).body}` }));
  if (missing.length > 0) files.push({ kind: 'key-file', text: `Not in the working copy: ${missing.join(', ')}` });
  return files.map((f, i) => ({ ...f, text: `${i === 0 ? '\n\n## Key files\n' : '\n\n'}${f.text}` }));
}
const asVisit = (pieces) => {
  const text = pieces.map((p) => p.text).join('');
  const parts = pieces.map((p) => ({ kind: p.kind, ...(p.name === undefined ? {} : { name: p.name }), chars: p.text.length }));
  return { text, parts, sha256: crypto.createHash('sha256').update(text).digest('hex') };
};
const refuseOver = (verdict) => {
  const o = verdict.over[0];
  throw Object.assign(new Error(`${o.kind} is ${o.size} characters; the limit is ${o.limit}`), { code: PLAN_MATERIAL_OVER });
};

// The planner's visit: -> { text, parts: [{ kind, chars, name? }], sha256 }. `issue` is the body, `keyFiles` is keyFileTexts'
// output, `conventions` is admit.json's [{ read, text }], `note` the maintainer's note of a change answer at a Plan hold
// (material.json's, a string or a list as Build's). A convention or a note over its limit refuses the visit (an error with
// code PLAN_MATERIAL_OVER); the issue is not refused here, the visit's size says whether it fits. A key file over limits.keyFileWhole
// goes as an outline under its own heading (keyFileEntry, #7198).
// The parts add up to the text: each holds its own heading line and the blank line before it, and the line naming the key
// files the working copy does not hold is a key-file part with no name.
function planInput({ proc, brief, issue, doneWhen, keyFiles, conventions, note, missing, refused }) {
  const step = planStep(proc);
  const verdict = checkLimits({ convention: conventions, note, missing }, step.material);
  if (!verdict.ok) refuseOver(verdict);
  const doneWhenText = doneWhen.map((d) => `${d.n}. ${d.text}`).join('\n');
  const head = [{ kind: 'brief', text: filledBrief(proc, step, brief) }, { kind: 'issue', text: `${PLAN_HEADINGS.item}${issue}` }, { kind: 'done-when', text: `${PLAN_HEADINGS.doneWhen}${doneWhenText}` }];
  const tail = [];
  if (conventions.length > 0) {
    tail.push({ kind: 'convention', text: `\n\n## Conventions\n${conventions.map((c) => `#### ${c.read}\n${c.text}`).join('\n\n')}` });
  }
  if (!isEmpty(note)) tail.push({ kind: 'note', text: `\n\n## The maintainer's note\n${itemsOf(note).map(renderItem).join('\n\n')}` });
  if (!isEmpty(missing)) tail.push({ kind: 'missing', text: `\n\n## What the last plan missed\n${itemsOf(missing).map(renderItem).join('\n\n')}` });
  return asVisit([...head, ...keyFilePieces(keyFiles, proc.limits[ROUTE]), ...tail, ...refusedPieces(refused)]);
}

// The split visit's text and parts (#7022): the plan brief, the done-when lines, the whole plan and the one task to split, then
// that task's files as a list, one line each: its repository-relative path and its size in characters, never its text (the
// planner reads what it needs with Read; a task too large for a build visit is so mostly because of its files, and sending
// their text would make the split as large). `files` is keyFileTexts' output for task `n`'s files; a file the working copy does
// not hold is listed as not in it. `workLeft`, when a non-empty string, is the Open: text of the task's last partial card (#7216),
// a guide to where to cut, sent after the files and before the refused reasons. The plan, the list and workLeft are refused over
// plan.split's material limits (PLAN_MATERIAL_OVER); callers cut workLeft to judge-try's WORK_LEFT_MAX, since an over-limit
// workLeft throws before splitVisit's fallback (refused dropped first, then workLeft) can drop it.
function splitInput({ proc, brief, plan, n, doneWhen, files, refused, workLeft }) {
  const step = splitStep(proc);
  const planText = JSON.stringify(plan);
  const list = keyFileLines(files.map((f) => ({ path: f.path, chars: f.text === null ? null : f.text.length })));
  const hasLeft = typeof workLeft === 'string' && workLeft !== '';
  const verdict = checkLimits({ plan: planText, 'task-files': list, ...(hasLeft ? { 'work-left': workLeft } : {}) }, step.material);
  if (!verdict.ok) refuseOver(verdict);
  const doneWhenText = doneWhen.map((d) => `${d.n}. ${d.text}`).join('\n');
  return asVisit([
    { kind: 'brief', text: filledBrief(proc, step, brief) },
    { kind: 'done-when', text: `${PLAN_HEADINGS.doneWhen}${doneWhenText}` },
    { kind: 'plan', text: `\n\n## The plan\n${planText}` },
    { kind: 'task', text: `\n\n## The task to split\nTask ${n}` },
    ...(files.length === 0 ? [] : [{ kind: 'task-files', text: `\n\n## The task's files\n${list}` }]),
    ...(hasLeft ? [{ kind: 'work-left', text: `\n\n## What the build visits left undone\nThe task's build tries ended twice on a partial card. Their edits are not kept: each new task starts from the last commit, not from the files as the working copy holds them now. The card's Open: lines, a guide to where to cut; your tasks still cover the whole task:\n${workLeft}` }] : []),
    ...refusedPieces(refused),
  ]);
}

// The planner's visit as both callers build it (run-item's planPhase and the replay harness's planTries): the plan brief, the
// done-when lines, the key files read from `workDir` (`keyFiles` being their paths), planInput's text and its size. It throws
// what planInput throws (PLAN_MATERIAL_OVER for a convention or a note over its limit). -> { doneWhen, input, fits, size }
function planVisit({ proc, issue, workDir, keyFiles, conventions, note, missing, refused }) {
  const brief = fs.readFileSync(path.join(BRIEFS_DIR, `${planStep(proc).brief}.md`), 'utf8');
  const doneWhen = doneWhenLines(issue);
  const texts = keyFileTexts(workDir, keyFiles);
  const build = (reasons) => {
    const input = planInput({ proc, brief, issue, doneWhen, keyFiles: texts, conventions, note, missing, refused: reasons });
    return { doneWhen, input, ...sizePlanVisit({ proc, parts: input.parts }) };
  };
  const v = build(refused);
  // A refused try's reasons never cost the try: a visit too large with them is sent without them.
  return !v.fits && refused ? build(undefined) : v;
}

// The split visit as both callers build it (#7022): the plan brief, task `n`'s files read from `workDir` (for their sizes), splitInput's text and
// its size, `size` shaped as sizePlanVisit's. Throws what splitInput throws, and for a task the plan does not hold. -> { input, fits, size }
function splitVisit({ proc, plan, n, doneWhen, workDir, refused, workLeft }) {
  const task = plan.tasks.find((t) => t.n === n);
  if (task === undefined) throw new Error(`the plan has no task ${n} to split`);
  const brief = fs.readFileSync(path.join(BRIEFS_DIR, `${splitStep(proc).brief}.md`), 'utf8');
  const files = keyFileTexts(workDir, task.files);
  const build = (reasons, left) => {
    const input = splitInput({ proc, brief, plan, n, doneWhen, files, refused: reasons, workLeft: left });
    return { input, ...sizePlanVisit({ proc, parts: input.parts, step: SPLIT_STEP }) };
  };
  // A visit too large is sent with less: without the refused reasons first, then without the work left (#7216).
  let v = build(refused, workLeft);
  if (!v.fits && refused) v = build(undefined, workLeft);
  if (!v.fits && workLeft) v = build(undefined, undefined);
  return v;
}

// -> { fits, size } with `size` as the checkpoint's planSize: tokens, what the visit may be, and each part's tokens, a
// part that has a name carrying it, so a hold or a give-back can name the large part.
function sizePlanVisit({ proc, parts, step = PLAN_STEP }) {
  const r = sizeVisit({ proc, route: ROUTE, step, parts });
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
  const own = engineFieldErrors(plan);
  const v = validatePlan(plan, { doneWhenCount: doneWhen.length, planLimit: limits[ROUTE].plan });
  if (own.length === 0 && v.ok) return { ok: true, plan };
  const errors = [...own, ...v.errors];
  if (own.length === 0 && onlyLongTitles(plan, v.errors)) {
    // The limit was measured on the reply as written; the fitted plan, titleFull included, is checked without it.
    const r = fitAndRevalidate(plan, v.errors, { doneWhenCount: doneWhen.length });
    return r.ok ? r : { ok: false, why: r.errors.join('; ') };
  }
  return { ok: false, why: errors.join('; ') };
}

// Shortens the over-long titles and validates the fitted plan again. -> { ok: true, plan } | { ok: false, errors } (the
// errors that sent it to the fit, then the re-validation's).
function fitAndRevalidate(plan, errors, opts) {
  const fitted = fitTitles(plan);
  const again = validatePlan(fitted, opts);
  return again.ok ? { ok: true, plan: fitted } : { ok: false, errors: [...errors, ...again.errors] };
}

// A reply task never carries titleFull: the engine writes it when it shortens a title. `offset` is where the reply's tasks sit
// in the plan validatePlan reads (parseSplit's changed plan), so every error of one reason numbers a task the same way.
const engineFieldErrors = (plan, offset = 0) => (plan && Array.isArray(plan.tasks) ? plan.tasks : [])
  .flatMap((t, i) => (t !== null && typeof t === 'object' && 'titleFull' in t ? [`tasks[${i + offset}].titleFull is written by the engine, not the planner`] : []));

// True when every error is "title too long" for a task whose title is a non-empty string over the maximum.
const TITLE_ERROR = new RegExp(`^tasks\\[(\\d+)\\]\\.title must be a non-empty string of at most ${PLAN_TITLE_MAX} characters$`);
function onlyLongTitles(plan, errors) {
  if (errors.length === 0) return false;
  return errors.every((e) => {
    const m = TITLE_ERROR.exec(e);
    const t = m && plan.tasks[Number(m[1])];
    return Boolean(t) && typeof t.title === 'string' && t.title.length > PLAN_TITLE_MAX;
  });
}

// Shortens a title over PLAN_TITLE_MAX at a word boundary (a hard cut when it has no space in its first half), ends it with
// an ellipsis, and keeps the original as titleFull. The first-half rule is #7203's (AC1, plan review Clarification 1): a word
// cut is taken only where the title has a word boundary in its first half. -> a copy of the plan.
function fitTitles(plan) {
  const fit = (title) => {
    const room = PLAN_TITLE_MAX - 1;
    const spaceInFirstHalf = /\s/.test(title.slice(0, Math.ceil(title.length / 2)));
    let cut = -1;
    if (spaceInFirstHalf) for (let i = room; i >= 0; i--) if (/\s/.test(title[i])) { cut = i; break; }
    const word = cut >= 0 ? title.slice(0, cut).trimEnd() : '';
    return `${word === '' ? title.slice(0, room) : word}…`;
  };
  const copy = JSON.parse(JSON.stringify(plan));
  for (const t of copy.tasks) {
    if (typeof t.title === 'string' && t.title.length > PLAN_TITLE_MAX) { t.titleFull = t.title; t.title = fit(t.title); }
  }
  return copy;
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
  const own = engineFieldErrors(reply, at);
  let changed = { v: 1, tasks: [...plan.tasks.slice(0, at), ...reply.tasks, ...later] };
  const opts = { doneWhenCount: doneWhen.length, planLimit: limits[ROUTE].plan };
  const v = validatePlan(changed, opts);
  let errors = [...own, ...(v.ok ? [] : v.errors)];
  if (own.length === 0 && !v.ok && onlyLongTitles(changed, v.errors)) {
    // Unlike parsePlan, the plan limit applies to the fitted plan, titleFull included: the changed plan is what plan.json
    // holds and the next split visit sends (#7203's plan review, Clarification 2).
    const r = fitAndRevalidate(changed, v.errors, opts);
    if (r.ok) { changed = r.plan; errors = []; } else errors = r.errors;
  }
  return errors.length === 0 ? { ok: true, plan: changed } : { ok: false, why: `the changed plan is not valid: ${errors.join('; ')}` };
}

// A copy of the plan whose titles and needs' words (the planner's own text, which leaves the machine on an event or a
// comment) pass the path scrub, then redactOrWithhold, then a cut to the shape's maximum. `files` and `tests` stay as written.
// A task's titleFull passes the same scrub and redaction but is never cut: it exists to keep the whole title the engine
// shortened (#7203); only the plan limit, measured on the reply, bounds it.
function scrubPlan(plan, scrub) {
  const clean = (t, max) => {
    const r = redactOrWithhold(scrub(t));
    return r.text === WITHHELD_TEXT ? CANNOT_SHOW : r.text.slice(0, max);
  };
  const redactNoCut = (t) => {
    const r = redactOrWithhold(scrub(t));
    return r.text === WITHHELD_TEXT ? CANNOT_SHOW : r.text;
  };
  const copy = JSON.parse(JSON.stringify(plan));
  for (const task of copy.tasks) {
    task.title = clean(task.title, PLAN_TITLE_MAX);
    if (task.titleFull !== undefined) task.titleFull = redactNoCut(task.titleFull);
    for (const need of task.needs) need.words = clean(need.words, PLAN_WORDS_MAX);
  }
  return copy;
}

const writePlan = (itemDir, plan) => writeObject(itemDir, 'plan.json', plan);

// The sha256 of plan.json's bytes, or null when the item has none: what a split began on (the checkpoint's splitFrom).
function planSha(itemDir) {
  let bytes;
  try { bytes = fs.readFileSync(path.join(itemDir, 'plan.json')); } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// -> the plan, or null when the item has none; a file that is there and is not a valid plan is a CheckpointError. The plan's
// length is not measured again: the limit bounds the planner's reply (parsePlan), and the kept copy is scrubbed, which can
// lengthen a title or a need's words (CANNOT_SHOW, a redaction), so a reply just under the limit stays readable.
function readPlan(itemDir, { doneWhenCount }) {
  const plan = readObject(itemDir, 'plan.json');
  if (plan === null) return null;
  const v = validatePlan(plan, { doneWhenCount });
  if (!v.ok) throw named('CHECKPOINT_INVALID', `plan.json is invalid: ${v.errors.join('; ')}`);
  return plan;
}

// The planner's read-only launch (#7021): review.js's launchReadOnly for `step`, `input` being its visit's text (name
// `{prefix}-{number}-{starts}`). A reply is read only from a worker that ended, and `parse(text)` reads it. runPlan and runSplit
// are this, so both are launched and judged the same way.
// ctx: as runReview's, less card and brief. -> { outcome, reason, detail, block, reply, outputFile, tallyFile, name, starts, try }
//    | { setupFault: true, detail }
async function runReadOnlyPlan({ ctx, step, prefix, try: tryNo, input, parse, signal }) {
  const r = await launchReadOnly({ ctx, step, prefix, input, signal });
  if (r.setupFault) return r;
  const reply = r.launch.outcome === 'ended' ? parse(replyText(r.launch.outputFile)) : null;
  return launchResult({ ...r, tryNo, reply });
}

// The plan.write launch, name `plan-{number}-{starts}`.
const runPlan = ({ ctx, try: tryNo, input, doneWhen, signal }) =>
  runReadOnlyPlan({ ctx, step: planStep(ctx.proc), prefix: 'plan', try: tryNo, input, parse: (text) => parsePlan(text, { doneWhen, limits: ctx.proc.limits }), signal });

// The plan.split launch (#7022), name `split-{number}-{starts}`; the reply is the tasks that replace task `n`, read as the changed plan.
const runSplit = ({ ctx, try: tryNo, input, plan, n, doneWhen, signal }) =>
  runReadOnlyPlan({ ctx, step: splitStep(ctx.proc), prefix: 'split', try: tryNo, input, parse: (text) => parseSplit(text, { plan, n, doneWhen, limits: ctx.proc.limits }), signal });

// The reasons a refused plan or split reply was refused for, cut to PLAN_REFUSED_MAX, or null when the try's reply was not
// refused (it passed, or the worker died, went silent or hit the ceiling): what the next try's visit carries as `refused`.
const NO_REASON = 'the reply was refused with no reason given';
const refusalOf = (r) => (r.outcome === 'ended' && r.reply && r.reply.ok === false ? (typeof r.reply.why === 'string' && r.reply.why !== '' ? r.reply.why : NO_REASON).slice(0, PLAN_REFUSED_MAX) : null);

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
  return { entry: { outcome: 'ended', reason: r.reason, card: 'invalid' } };
}

// What a split try's end was: the same decision as a plan try's, with `plan` the changed plan.
const splitEnd = planEnd;

module.exports = { runPlan, planEnd, planStep, PLAN_STEP, SPLIT_STEP, splitStep, splitInput, splitVisit, runSplit, splitEnd, PLAN_MATERIAL_OVER, PLAN_REFUSED_MAX, refusalOf, CANNOT_SHOW, doneWhenLines, keyFileTexts, planInput, sizePlanVisit, planVisit, parsePlan, parseSplit, fitTitles, scrubPlan, writePlan, planSha, readPlan };
