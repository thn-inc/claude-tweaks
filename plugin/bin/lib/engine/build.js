'use strict';
// The engine's Build step (#6384): the worker's three inputs, the limits checked before it starts, the card it leaves,
// and the checks that run after it. Every limit comes from the process data (`plugin/engine/process.json`); the one
// number this module owns is the card file's byte cap (64 KB, a guard against a hostile file).
//
// The inputs, in this order: the brief (plugin/engine/briefs/implement.md, with {turns}, {test} and {card} filled from
// the process data and the project card, then the project card's convention map: `- {paths}: read {document}`, one whole
// line per convention, none dropped or cut, since the check after the worker enforces every one), the handoff card (the
// issue number and title on the first visit, when no card exists yet), then the material by kind. An unknown {token} in
// the brief is an error; text of the material and the substituted values are never read for tokens.
//
// Which card is handed over. `handoff-card.txt` in the item's folder is the hand-over card: written only when a worker
// ended or hit a ceiling and left a valid card, never by a dead or stopped one. `start-card.json` is `{ visit, card }`:
// the card the Build visit began with (`card` null when there was none), taken on the first launch of that visit, keyed
// by the checkpoint's `visit`, and kept until a launch of a different visit replaces it. A repeat of any try of the same
// visit (a restart, an incomplete stream) therefore reads the same start card. The visit is the on-disk checkpoint's, or
// else the caller's copy; with neither, the launch is a setup fault. runBuild's `card` argument chooses: 'hand-over'
// (default, the latest) or 'start' (a fresh try, or a repeat, from the card the visit began with).
//
// Material is an object by kind (the kinds of the step's `material` in the process data). A value is a string, or an
// array of strings and `{ read, text }` documents (`convention`). `failing-output` and `earlier-try` are cut, to their
// last `limit` characters after a first line saying how much was cut; any other kind over its limit refuses the visit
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
// launch, so a worker name `build-{n}-{starts}` is never used twice and no other key of a stale copy is written back.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const workspace = require('./workspace');
const checkpoint = require('./checkpoint');
const paths = require('./paths');
const { launchWorker } = require('./worker');
const { workerSteps, validateHandoffCard, BRIEFS_DIR } = require('./shapes');
const { canonicalPath } = require('../issues/blast-radius');
const { canonicalRealpath } = require('../path-guard');

const CARD_FILE = 'HANDOFF-CARD.txt';
const MAX_CARD_BYTES = 64 * 1024;
// Kinds that are cut, not refused: the end of a failing output or of an earlier try is what matters.
const CUT_KINDS = Object.freeze(['failing-output', 'earlier-try']);
const TOKEN = /\{([^{}]*)\}/g;

// Untrusted text with each run of control characters (a line break included) as one space; nothing else is touched.
const printable = (v) => String(v === undefined || v === null ? '' : v).replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ');

// Untrusted text as one line for a message: control characters become spaces, runs of spaces one, trimmed, capped.
function collapse(v, max = 200) {
  const t = printable(v).replace(/ +/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

function implementStep(proc) {
  const step = workerSteps(proc).get('build.implement');
  if (!step) throw new Error('the process data has no build.implement worker step');
  return step;
}

// ---- material ----

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const itemsOf = (v) => (Array.isArray(v) ? v : [v]);
const textOf = (item) => (item !== null && typeof item === 'object' ? String(item.text === undefined || item.text === null ? '' : item.text) : String(item));
const sizeOf = (v) => itemsOf(v).reduce((n, item) => n + textOf(item).length, 0);

// -> { ok, over: [{ kind, size, limit }] }; a kind that is cut is never over, and a kind the step has no limit for is over 0.
function checkLimits(material, limits) {
  const over = [];
  for (const [kind, value] of Object.entries(material || {})) {
    if (isEmpty(value)) continue;
    if (CUT_KINDS.includes(kind) && kind in limits) continue;
    const size = sizeOf(value);
    const limit = kind in limits ? limits[kind] : 0;
    if (size > limit) over.push({ kind, size, limit });
  }
  return { ok: over.length === 0, over };
}

// A cut kind as its last `limit` characters under a first line that says how many were cut.
function cutTail(kind, value, limit) {
  const text = itemsOf(value).map(textOf).join('\n\n');
  if (text.length <= limit) return { text, size: text.length };
  const tail = text.slice(-limit);
  return { text: `[${kind}: the first ${text.length - limit} characters are cut; the last ${limit} follow]\n${tail}`, size: tail.length };
}

const renderItem = (item) => (item !== null && typeof item === 'object' && typeof item.read === 'string' ? `#### ${collapse(item.read)}\n${textOf(item)}` : textOf(item));

// The documents a worker was handed (material.convention entries with a `read` path), by comparison form.
function handedReads(material) {
  const out = new Set();
  for (const item of itemsOf(material && material.convention)) {
    if (item !== null && typeof item === 'object' && typeof item.read === 'string') out.add(canonicalPath(item.read));
  }
  return out;
}

// ---- the input ----

function fillBrief(brief, values) {
  const unknown = [...String(brief).matchAll(TOKEN)].map((m) => m[1]).find((k) => !Object.hasOwn(values, k));
  if (unknown !== undefined) throw new Error(`the brief holds an unknown {${unknown}}`);
  return String(brief).replace(TOKEN, (_, k) => String(values[k]));
}

function conventionMap(conventions) {
  const list = Array.isArray(conventions) ? conventions : [];
  if (list.length === 0) return '';
  const head = 'Conventions (read the document before you edit under its paths):';
  return [head, ...list.map((c) => `- ${printable(c.paths)}: read ${printable(c.read)}`)].join('\n');
}

// -> { text, sizes: { brief, card, material: { kind: size }, total } }. Throws when a kind that is not cut is over its limit.
function buildInput({ proc, brief, card, material = {}, projectCard }) {
  const step = implementStep(proc);
  const verdict = checkLimits(material, step.material);
  if (!verdict.ok) {
    const o = verdict.over[0];
    throw new Error(`${o.kind} is ${o.size} characters; the limit is ${o.limit}`);
  }
  const test = projectCard && projectCard.tests && projectCard.tests.affected;
  if (typeof test !== 'string' || test === '') throw new TypeError('the project card has no tests.affected');
  const head = fillBrief(brief, { turns: step.turns, test, card: proc.handoffCard }).trimEnd();
  const map = conventionMap(projectCard.conventions);
  const slot = String(card === undefined || card === null ? '' : card);
  const parts = [head];
  if (map) parts.push(map);
  parts.push(`## Task so far\n${slot}`);
  const sizes = { brief: head.length + map.length, card: slot.length, material: {} };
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
  const out = { status, text: read.text };
  if (status === 'gap') {
    const open = lines.findIndex((l) => l.startsWith('Open:'));
    const end = lines.findIndex((l) => l.startsWith('STATUS:'));
    const section = [lines[open].slice('Open:'.length), ...lines.slice(open + 1, end)];
    const at = section.findIndex((l) => /^\s*Reading:/i.test(l));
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
      const rel = path.relative(base, path.resolve(bases[0], p));
      if (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)) return canonicalPath(rel);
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

const START_CARD = 'start-card.json';

// The card Build visit `visit` began with, or null when it began with none. The file holds the card of one visit, `{ visit,
// card }`: when it names another visit (or is absent or damaged) the hand-over card as it stands now is that visit's
// start, and is written down; when it names this one it is returned as it is, whatever the hand-over card has become.
function startCardOf(itemDir, visit) {
  const file = path.join(itemDir, START_CARD);
  const text = files.readText(file);
  let saved = null;
  if (text !== null) { try { saved = JSON.parse(text); } catch { /* damaged: this visit's start is taken again */ } }
  if (saved !== null && typeof saved === 'object' && saved.visit === visit && (saved.card === null || typeof saved.card === 'string')) return saved.card;
  const card = checkpoint.readCard(itemDir);
  files.writeJsonAtomic(file, { visit, card });
  return card;
}

function setup(detail, extra = {}) { return { setupFault: true, detail: collapse(detail, 400), ...extra }; }

// ctx (the caller's): proc, projectCard, itemDir, workDir, settingsDir, number, title, checkpoint, account, model, exec,
//   github; optional effort, outDir (default itemDir), readPaths, brief (default the shipped brief), launchWorker and
//   deps (the launcher and its seams), platform, env, bin.
// `card` chooses the card handed over: 'hand-over' (default) or 'start' (see the header); `try` is only a label of the
// result, the start card follows the checkpoint's `visit`. A signal that is already aborted returns an interrupted result
// before anything is counted or checked.
// -> { outcome, reason, detail, block, card, outputFile, tallyFile, name, starts, checkpoint }
//    | { refused: kind[], over } | { setupFault: true, detail, checkpoint? (once the start was written) }
async function runBuild({ ctx, try: tryNo, material = {}, signal, card: which = 'hand-over' }) {
  if (signal && signal.aborted) {
    return {
      outcome: 'interrupted', reason: signal.reason === 'pause' ? 'pause' : 'engine-restart', detail: null, block: null,
      card: { status: 'none', text: null }, outputFile: null, tallyFile: null, name: null, starts: null, try: tryNo, checkpoint: ctx.checkpoint,
    };
  }
  const step = implementStep(ctx.proc);
  const verdict = checkLimits(material, step.material);
  if (!verdict.ok) return { refused: verdict.over.map((o) => o.kind), over: verdict.over };
  const { itemDir, workDir, exec, github, projectCard } = ctx;
  let launch;
  let starts;
  let written;
  let name;
  try {
    if (workspace.isTracked({ exec, github, workDir, file: CARD_FILE })) return setup(`${CARD_FILE} is tracked in the repository; the engine cannot use it for the card`);
    const stuck = removeCardFile(workDir);
    if (stuck) return setup(stuck);
    const brief = ctx.brief !== undefined ? ctx.brief : fs.readFileSync(path.join(BRIEFS_DIR, `${step.brief}.md`), 'utf8');
    const onDisk = checkpoint.readCheckpoint(itemDir);
    const visit = onDisk && Number.isInteger(onDisk.visit) ? onDisk.visit : ctx.checkpoint && ctx.checkpoint.visit;
    if (!Number.isInteger(visit)) return setup('the checkpoint has no visit; the card a Build visit began with is kept per visit');
    const start = startCardOf(itemDir, visit);
    const earlier = which === 'start' ? start : checkpoint.readCard(itemDir);
    const { text } = buildInput({ proc: ctx.proc, brief, card: earlier !== null ? earlier : `#${ctx.number} ${ctx.title}`, material, projectCard });
    starts = Math.max((ctx.checkpoint && ctx.checkpoint.starts) || 0, (onDisk && onDisk.starts) || 0) + 1;
    written = checkpoint.writeCheckpoint(itemDir, checkpoint.bump(onDisk || ctx.checkpoint, { starts }), ctx.now);
    name = `build-${ctx.number}-${starts}`;
    const opts = {
      step, worker: ctx.proc.worker, input: text, model: ctx.model, account: ctx.account, name,
      workingCopy: workDir, outDir: ctx.outDir || itemDir, settingsDir: ctx.settingsDir, readPaths: ctx.readPaths || [],
      testCommand: projectCard.tests.affected, signal,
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
  };
}

// The checks after a worker. The order is the contract: assertNoNestedRepo, stageTree, changedFiles({ base, tree }) (one
// snapshot, the tree being the only one a commit may hold), then the screens and the convention checks over exactly those
// paths. ctx: exec, github, workDir, base, projectCard, material (what was handed). `workerStreams` are the output files
// of every worker of the item, oldest first: the change list covers the whole item, so a document read on an earlier
// visit counts. A stream with no `result` line (a worker stopped at a ceiling or killed, its last line perhaps cut) is
// still evidence when it is an earlier worker's: each complete line is read, a Read counts when its tool_result is also
// in the stream and is not an error, and a cut or unparseable line is ignored; an absent or unreadable earlier stream
// adds nothing. The last worker's stream with no `result` line is `incompleteStream`, and so is no stream at all.
// `status` is the card's word; `done` with no change against `base`
// is returned as `none` (the worker built nothing).
// -> { changed, tree, screens, missingConventions: [{ read, paths }], noChange, status? } | { incompleteStream: true }
function afterBuild({ ctx, workerStreams, status }) {
  const { exec, github, workDir, base, projectCard = {} } = ctx;
  const stuck = removeCardFile(workDir);
  if (stuck) throw new Error(stuck);
  workspace.assertNoNestedRepo({ exec, github, workDir });
  const tree = workspace.stageTree({ exec, github, workDir });
  const changed = workspace.changedFiles({ exec, github, workDir, base, tree });
  const screens = paths.matching(changed, projectCard.screens || []);
  const streams = Array.isArray(workerStreams) ? workerStreams : [];
  const have = handedReads(ctx.material);
  for (let i = 0; i < streams.length; i++) {
    const seen = readsFromStream(streams[i], { workDir });
    if (!seen.complete && i === streams.length - 1) return { incompleteStream: true };
    for (const r of seen.complete ? seen.reads : seen.confirmed) have.add(r);
  }
  if (streams.length === 0) return { incompleteStream: true };
  const missingConventions = paths.conventionsFor(changed, projectCard.conventions).filter((c) => !have.has(canonicalPath(c.read)));
  const out = { changed, tree, screens, missingConventions, noChange: changed.length === 0 };
  if (status !== undefined) out.status = status === 'done' && changed.length === 0 ? 'none' : status;
  return out;
}

module.exports = { CARD_FILE, buildInput, checkLimits, handedReads, readCardFile, readsFromStream, runBuild, afterBuild, collapse };
