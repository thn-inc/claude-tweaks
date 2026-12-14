'use strict';
// The engine's Build step (#6384): the worker's three inputs, the limits checked before it starts, the card it leaves,
// and the checks that run after it. Every limit comes from the process data (`plugin/engine/process.json`); the one
// number this module owns is the card file's byte cap (64 KB, a guard against a hostile file).
//
// The inputs, in this order: the brief (plugin/engine/briefs/implement.md, with {turns}, {test} and {card} filled from
// the process data and the project card, then the project card's convention map: `- {paths}: read {document}`, one whole
// line per convention, none dropped or cut, since the check after the worker enforces every one), the handoff card (the
// checkpoint's `startCard`, the issue number and title when it is null), then the material by kind. An unknown {token} in
// the brief is an error; text of the material and the substituted values are never read for tokens.
//
// Which card is handed over. Always the on-disk checkpoint's `startCard`: the card the running try started from (null:
// it started with none, so the slot holds the issue number and title), which the loop writes in the same checkpoint write
// as `startTree`. A repeat of a try after a restart, and a fresh try, therefore get the card of their own `startTree`
// whatever `handoff-card.txt` has become since. `handoff-card.txt` in the item's folder is only what the last worker left:
// written when a worker ended or hit a ceiling and left a valid card, never by a dead or stopped one; the loop reads it
// when it takes a new `startTree`. No checkpoint on disk, or one with no `startCard` key, is a setup fault: the engine
// writes the key before a Build launch, and a guessed card would hand over edits a restore undid.
//
// Material is an object by kind (the kinds of the step's `material` in the process data). A value is a string, or an
// array of strings and `{ read, text }` documents (`convention`). `failing-output` and `earlier-try` are cut, to their
// last `limit` characters after a first line saying how much was cut (a `failing-output` that holds failure blocks keeps
// them first); `order` is cut too, but keeps its first `limit` characters; any other kind over its limit refuses the visit
// before a worker starts (a convention set is never cut: it is named).
//
// The card's place is HANDOFF-CARD.txt in the root of the working copy. The engine deletes it before each launch, reads
// it once after the worker ends with a no-follow open (a link, a directory, a file over 64 KB is `invalid`; none of them
// is followed or read), copies a valid card to handoff-card.txt in the item's folder, and deletes it from the working
// copy, so it is in no diff and no commit. A tracked HANDOFF-CARD.txt is a setup fault. The card's text is untrusted:
// what this module returns of it for a message (a gap's question and reading) is one printable line.
//
// `outcome` and `reason` of a result are the launcher's own words, unchanged. `card.status` is a second, separate word:
// done, partial, gap (the card's STATUS), none (no file), invalid, too-long.
//
// runBuild writes the checkpoint's `starts` counter (the only key it changes) into the checkpoint on disk before each
// launch, so a worker name `build-{n}-{starts}` is never used twice. It reads the checkpoint itself: no caller copy.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const workspace = require('./workspace');
const checkpoint = require('./checkpoint');
const paths = require('./paths');
const { launchWorker } = require('./worker');
const { workerSteps, validateHandoffCard, cardNeed, cardOpenReading, BRIEFS_DIR } = require('./shapes');
const { canonicalPath } = require('../issues/blast-radius');
const { canonicalRealpath } = require('../path-guard');
const { isPathContained } = require('../shared-primitives');
const { itemsOf, checkLimits, fillBrief, materialSections, setup } = require('./worker-material');

const CARD_FILE = 'HANDOFF-CARD.txt';
const MAX_CARD_BYTES = 64 * 1024;

const { printable, collapse } = files;

function implementStep(proc) {
  const step = workerSteps(proc).get('build.implement');
  if (!step) throw new Error('the process data has no build.implement worker step');
  return step;
}

// ---- material ----

// The documents a worker was handed (material.convention entries with a `read` path), by comparison form.
function handedReads(material) {
  const out = new Set();
  for (const item of itemsOf(material && material.convention)) {
    if (item !== null && typeof item === 'object' && typeof item.read === 'string') out.add(canonicalPath(item.read));
  }
  return out;
}

// ---- the input ----

function conventionMap(conventions) {
  const list = Array.isArray(conventions) ? conventions : [];
  if (list.length === 0) return '';
  const head = 'Conventions (read the document before you edit under its paths):';
  return [head, ...list.map((c) => `- ${printable(c.paths)}: read ${printable(c.read)}`)].join('\n');
}

// The brief's three pieces: the brief filled with {turns} (the step's), {test} (the card's tests.affected) and {card} (the
// process data's), the `needs` fragment filled with the same values, and the project card's convention map.
function briefPieces({ proc, step, brief, projectCard, needs }) {
  const test = projectCard && projectCard.tests && projectCard.tests.affected;
  if (typeof test !== 'string' || test === '') throw new TypeError('the project card has no tests.affected');
  const values = { turns: step.turns, test, card: proc.handoffCard };
  const head = fillBrief(brief, values).trimEnd();
  const fragment = typeof needs === 'string' ? fillBrief(needs, values).trim() : '';
  return { head, fragment, map: conventionMap(projectCard.conventions) };
}

function headParts({ head, fragment, map }) {
  return [head, ...(fragment ? [fragment] : []), ...(map ? [map] : [])];
}

// The filled brief, the needs fragment and the convention map, one blank line between, as every worker input of a Build
// step opens (buildInput, and task.js' shared part).
function briefHead(args) {
  return headParts(briefPieces(args)).join('\n\n');
}

// -> { text, sizes: { brief, card, material: { kind: size }, total } }. Throws when a kind that is not cut is over its limit.
// `needs` (a brief fragment, text) is filled with the same values and follows the filled brief, one blank line between.
function buildInput({ proc, brief, card, material = {}, projectCard, needs }) {
  const step = implementStep(proc);
  const verdict = checkLimits(material, step.material);
  if (!verdict.ok) {
    const o = verdict.over[0];
    throw new Error(`${o.kind} is ${o.size} characters; the limit is ${o.limit}`);
  }
  const { head, fragment, map } = briefPieces({ proc, step, brief, projectCard, needs });
  const slot = String(card === undefined || card === null ? '' : card);
  const parts = [...headParts({ head, fragment, map }), `## Task so far\n${slot}`];
  const sizes = { brief: head.length + fragment.length + map.length, card: slot.length, material: {} };
  const { sections, sizes: kindSizes } = materialSections({ limits: step.material, material });
  Object.assign(sizes.material, kindSizes);
  if (sections.length) parts.push(`## Material\n${sections.join('\n\n')}`);
  sizes.total = sizes.brief + sizes.card + Object.values(sizes.material).reduce((a, b) => a + b, 0);
  return { text: `${parts.join('\n\n')}\n`, sizes };
}

// ---- the card file ----

// -> { kind: 'none' } | { kind: 'invalid', why } | { kind: 'text', text }. Opened without following a link, size-checked
// before and after the open; the file is never read through a link.
function readCardFile(file) {
  let st;
  try { st = fs.lstatSync(file); } catch (err) {
    return err.code === 'ENOENT' ? { kind: 'none' } : { kind: 'invalid', why: `cannot be read (${err.code || 'error'})` };
  }
  if (st.isSymbolicLink()) return { kind: 'invalid', why: 'is a link' };
  if (st.isDirectory()) return { kind: 'invalid', why: 'is a directory' };
  if (!st.isFile()) return { kind: 'invalid', why: 'is not a regular file' };
  if (st.size > MAX_CARD_BYTES) return { kind: 'invalid', why: `is over ${MAX_CARD_BYTES / 1024} KB` };
  let fd;
  // O_NONBLOCK: a FIFO swapped in after the lstat must not block the open (the kind is checked on the descriptor).
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)); } catch (err) {
    return { kind: 'invalid', why: err.code === 'ELOOP' ? 'is a link' : `cannot be read (${err.code || 'error'})` };
  }
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()) return { kind: 'invalid', why: 'is not a regular file' };
    const buf = Buffer.alloc(MAX_CARD_BYTES + 1);
    let n = 0;
    while (n <= MAX_CARD_BYTES) {
      const got = fs.readSync(fd, buf, n, buf.length - n, null);
      if (got === 0) break;
      n += got;
    }
    if (n > MAX_CARD_BYTES) return { kind: 'invalid', why: `is over ${MAX_CARD_BYTES / 1024} KB` };
    return { kind: 'text', text: buf.toString('utf8', 0, n) };
  } catch (err) {
    return { kind: 'invalid', why: `cannot be read (${err.code || 'error'})` };
  } finally {
    fs.closeSync(fd);
  }
}

// Removes the card file from the working copy: a file or a link is unlinked, a directory renamed aside and deleted.
// -> null, or one line saying why it is still there.
function removeCardFile(workDir) {
  const file = path.join(workDir, CARD_FILE);
  let st;
  try { st = fs.lstatSync(file); } catch { return null; }
  try {
    if (st.isDirectory()) {
      const aside = path.join(path.dirname(workDir), `.gone-${files.hex(6)}`);
      fs.renameSync(file, aside);
      try { files.removeTree(aside); } catch { /* left in the item folder; the next clone of this item sweeps it */ }
    } else fs.unlinkSync(file);
  } catch (err) {
    return `${CARD_FILE} could not be removed from the working copy (${err.code || 'error'})`;
  }
  return null;
}

// The reading of a card file as { status, text, ... }.
function cardResult(read, limit) {
  if (read.kind === 'none') return { status: 'none', text: null };
  if (read.kind === 'invalid') return { status: 'invalid', text: null, why: read.why };
  const norm = read.text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (norm.length > limit) return { status: 'too-long', text: null, size: norm.length };
  const verdict = validateHandoffCard(read.text, { limit });
  if (!verdict.ok) return { status: 'invalid', text: null, why: collapse(verdict.errors.join('; '), 300) };
  const lines = norm.split('\n');
  const status = lines.filter((l) => l.startsWith('STATUS:')).pop().slice('STATUS:'.length).trim();
  const out = { status, text: read.text, need: cardNeed(norm) };
  if (status === 'gap') {
    const { section, at } = cardOpenReading(lines);
    // the question is what comes before the Reading line; the reading is that line and the lines that wrap after it
    out.question = collapse((at < 0 ? section : section.slice(0, at)).join(' '), 400);
    if (out.question === '') return { status: 'invalid', text: null, why: 'a gap card needs its question in Open:' };
    out.reading = at < 0 ? null : collapse([section[at].replace(/^\s*Reading:\s*/i, ''), ...section.slice(at + 1)].join(' '), 200);
  }
  return out;
}

// ---- the stream ----

function realOrSelf(p) {
  try { return canonicalRealpath(p); } catch { return p; }
}

// The paths the worker read with the Read tool, repo-relative. `complete` is false when a line does not parse or no
// `result` line closes the stream. A Read through Bash is not counted, and a Read whose tool_result is an error (the file
// was not there) is not a read. `confirmed` is the subset whose tool_result is also in the stream: the evidence a stream
// that was cut short (no `result` line, possibly a cut last line) still gives. `calls` is the number of Read tool uses.
function readsFromStream(outputFile, { workDir } = {}) {
  const reads = new Set();
  const confirmed = new Set();
  let text;
  try { text = fs.readFileSync(outputFile, 'utf8'); } catch { return { complete: false, reads, confirmed, calls: 0 }; }
  const bases = workDir ? [...new Set([workDir, realOrSelf(workDir)])] : [];
  const relative = (p) => {
    for (const base of bases) {
      const abs = path.resolve(bases[0], p);
      if (isPathContained(abs, base)) return canonicalPath(path.relative(base, abs));
    }
    return null;
  };
  let complete = true;
  let closed = false;
  const calls = new Set();
  const byId = new Map();
  const failed = new Set();
  const answered = new Set();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let obj;
    try { obj = JSON.parse(line); } catch { complete = false; continue; }
    if (!obj || typeof obj !== 'object') continue;
    if (obj.type === 'result') closed = true;
    const content = obj.message && Array.isArray(obj.message.content) ? obj.message.content : [];
    for (const b of content) {
      if (b && b.type === 'tool_result' && typeof b.tool_use_id === 'string') (b.is_error === true ? failed : answered).add(b.tool_use_id);
      if (obj.type !== 'assistant' || !b || b.type !== 'tool_use' || b.name !== 'Read') continue;
      const id = typeof b.id === 'string' ? b.id : `line-${calls.size}`;
      calls.add(id);
      const file = b.input && b.input.file_path;
      if (typeof file === 'string' && file !== '') {
        const rel = relative(file);
        if (rel !== null) byId.set(id, rel);
      }
    }
  }
  for (const [id, rel] of byId) {
    if (failed.has(id)) continue;
    reads.add(rel);
    if (answered.has(id)) confirmed.add(rel);
  }
  return { complete: complete && closed, reads, confirmed, calls: calls.size };
}

// ---- running a visit ----

// The result of a launch asked under a signal that is already aborted: nothing read, counted or checked.
function interruptedResult(signal, tryNo) {
  return {
    outcome: 'interrupted', reason: signal.reason === 'pause' ? 'pause' : 'engine-restart', detail: null, block: null,
    card: { status: 'none', text: null }, outputFile: null, tallyFile: null, name: null, starts: null, try: tryNo, checkpoint: null,
  };
}

// ctx (the caller's): proc, projectCard, itemDir, workDir, settingsDir, number, title, account, model, exec, github;
//   optional effort, outDir (default itemDir), readPaths, brief (default the shipped brief), wider (true: the Needs fragment follows
//   the brief; needsBrief replaces the shipped one), launchWorker and deps (the
//   launcher and its seams), platform, env, bin, now. The checkpoint is read from the item's folder: there is no caller
//   copy of it. `try` is only a label of the result. A signal that is already aborted returns an interrupted result
//   (`checkpoint: null`) before anything is read, counted or checked.
// -> { outcome, reason, detail, block, card, outputFile, tallyFile, name, starts, checkpoint }
//    | { refused: kind[], over } | { setupFault: true, detail, checkpoint? (once the start was written) }
async function runBuild({ ctx, try: tryNo, material = {}, signal }) {
  if (signal && signal.aborted) return interruptedResult(signal, tryNo);
  const step = implementStep(ctx.proc);
  const verdict = checkLimits(material, step.material);
  if (!verdict.ok) return { refused: verdict.over.map((o) => o.kind), over: verdict.over };
  return launchVisit({
    ctx, step, tryNo, signal,
    nameOf: (starts) => `build-${ctx.number}-${starts}`,
    inputOf: (onDisk) => {
      if (onDisk.startCard === undefined) return setup('the checkpoint has no startCard; the card a try starts from is written with its startTree');
      const brief = ctx.brief !== undefined ? ctx.brief : fs.readFileSync(path.join(BRIEFS_DIR, `${step.brief}.md`), 'utf8');
      let needs;
      if (ctx.wider === true) needs = ctx.needsBrief !== undefined ? ctx.needsBrief : fs.readFileSync(path.join(BRIEFS_DIR, 'needs.md'), 'utf8');
      return buildInput({ proc: ctx.proc, brief, card: onDisk.startCard !== null ? onDisk.startCard : `#${ctx.number} ${ctx.title}`, material, projectCard: ctx.projectCard, needs }).text;
    },
  });
}

// One worker launch of a Build step (runBuild's, and task.js' runTask): the card file checked and removed, the start
// counted in the on-disk checkpoint, the worker launched with `step`'s tools and turns, and its card read, kept and removed.
// `inputOf(onDisk)` is the input text, or a setup result; `nameOf(starts)` the worker's name.
async function launchVisit({ ctx, step, tryNo, signal, inputOf, nameOf }) {
  const { itemDir, workDir, exec, github, projectCard } = ctx;
  let launch;
  let starts;
  let written;
  let name;
  try {
    if (workspace.isTracked({ exec, github, workDir, file: CARD_FILE })) return setup(`${CARD_FILE} is tracked in the repository; the engine cannot use it for the card`);
    const stuck = removeCardFile(workDir);
    if (stuck) return setup(stuck);
    const onDisk = checkpoint.readCheckpoint(itemDir);
    if (onDisk === null) return setup('there is no checkpoint on disk; the engine writes it before a Build launch');
    const text = inputOf(onDisk);
    if (typeof text !== 'string') return text;
    starts = (onDisk.starts || 0) + 1;
    written = checkpoint.writeCheckpoint(itemDir, checkpoint.bump(onDisk, { starts }), ctx.now);
    name = nameOf(starts);
    const opts = {
      step, worker: ctx.proc.worker, input: text, model: ctx.model, account: ctx.account, name,
      workingCopy: workDir, outDir: ctx.outDir || itemDir, settingsDir: ctx.settingsDir, readPaths: ctx.readPaths || [],
      testCommand: projectCard.tests.affected, signal,
      ...(ctx.packages ? { packages: { home: ctx.packages.home } } : {}),
      ...(ctx.effort !== undefined ? { effort: ctx.effort } : {}),
      ...(ctx.platform !== undefined ? { platform: ctx.platform } : {}),
      ...(ctx.env !== undefined ? { env: ctx.env } : {}),
      ...(ctx.bin !== undefined ? { bin: ctx.bin } : {}),
    };
    launch = await (ctx.launchWorker || launchWorker)(opts, ctx.deps);
  } catch (err) {
    return setup(err && (err.message || err.code) ? String(err.message || err.code).split('\n')[0] : String(err), { ...(err && err.code ? { code: err.code } : {}), ...(written ? { checkpoint: written } : {}) });
  }
  const card = cardResult(readCardFile(path.join(workDir, CARD_FILE)), ctx.proc.handoffCard);
  const notes = [launch.detail];
  // Only a worker that ended, or stopped at a ceiling, hands its card on; a dead or stopped one leaves the hand-over card alone.
  if (card.text !== null && (launch.outcome === 'ended' || launch.outcome === 'ceiling')) {
    try { checkpoint.writeCard(itemDir, card.text); } catch (err) { notes.push(`the card could not be saved (${err.code || 'error'})`); }
  }
  notes.push(removeCardFile(workDir));
  return {
    outcome: launch.outcome, reason: launch.reason, detail: notes.filter(Boolean).join('; ') || null, block: launch.block, card,
    outputFile: launch.outputFile, tallyFile: launch.tallyFile, name, starts, try: tryNo, checkpoint: written,
    ...(launch.authFailed ? { authFailed: launch.authFailed } : {}),
  };
}

// What a worker built, from the working copy and its stream alone (no read of GitHub): stageTree (which refuses
// a nested repository first), changedFiles({ base, tree }) (one snapshot, the tree being the only one a commit may hold), and whether the last
// worker's stream is whole. It is all that decides whether a worker passed.
// -> { tree, changed, noChange } | { incompleteStream: true }
function builtTree({ ctx, workerStreams }) {
  const { exec, github, workDir, base } = ctx;
  const stuck = removeCardFile(workDir);
  if (stuck) throw new Error(stuck);
  const tree = workspace.stageTree({ exec, github, workDir });
  const changed = workspace.changedFiles({ exec, github, workDir, base, tree });
  const last = workerStreams[workerStreams.length - 1]; // none: a stream that cannot be read is not whole
  if (!readsFromStream(last, { workDir }).complete) return { incompleteStream: true };
  return { tree, changed, noChange: changed.length === 0 };
}

// The checks after a worker: builtTree, then the screens and the convention checks over exactly its paths.
// ctx: exec, github, workDir, base, projectCard, material (what was handed). `workerStreams` are the output files
// of every worker of the item, oldest first: the change list covers the whole item, so a document read on an earlier
// visit counts. A stream with no `result` line (a worker stopped at a ceiling or killed, its last line perhaps cut) is
// still evidence when it is an earlier worker's: each complete line is read, a Read counts when its tool_result is also
// in the stream and is not an error, and a cut or unparseable line is ignored; an absent or unreadable earlier stream
// adds nothing. The last worker's stream with no `result` line is `incompleteStream`, and so is no stream at all.
// -> { changed, tree, screens, missingConventions: [{ read, paths }], noChange } | { incompleteStream: true }
function afterBuild({ ctx, workerStreams }) {
  const { workDir, projectCard = {} } = ctx;
  const built = builtTree({ ctx, workerStreams });
  if (built.incompleteStream) return built;
  const { changed } = built;
  const have = handedReads(ctx.material);
  for (const stream of workerStreams) {
    const seen = readsFromStream(stream, { workDir });
    for (const r of seen.complete ? seen.reads : seen.confirmed) have.add(r);
  }
  const screens = paths.matching(changed, projectCard.screens || []);
  const missingConventions = paths.conventionsFor(changed, projectCard.conventions).filter((c) => !have.has(canonicalPath(c.read)));
  return { ...built, screens, missingConventions };
}

// The convention documents a convention-not-read trip back hands the next visit: those the visit was handed, then each
// of afterBuild's `missing` read by `read(rel)` (the text, or null when the document is not there), in order. A set is
// never cut, so one over `limit` (the step's convention limit, in characters) is refused whole.
// -> { docs } | { absent: rel } (the first document not there) | { over: { total, limit } }
function tripConventions({ material, missing, read, limit }) {
  const have = new Map(((material && material.convention) || []).map((d) => [d.read, d]));
  for (const m of missing) {
    const text = read(m.read);
    if (text === null) return { absent: m.read };
    have.set(m.read, { read: m.read, text });
  }
  const docs = [...have.values()];
  const total = docs.reduce((n, d) => n + d.text.length, 0);
  return total > limit ? { over: { total, limit } } : { docs };
}

module.exports = { CARD_FILE, briefHead, buildInput, checkLimits, handedReads, readCardFile, cardResult, removeCardFile, readsFromStream, runBuild, launchVisit, interruptedResult, builtTree, afterBuild, tripConventions };
