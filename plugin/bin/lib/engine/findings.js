'use strict';
// The Review step's findings: a reviewer's reply parsed, each finding routed to a state, and the item's
// findings.json written and read. Pure apart from the two file functions, the reads of the working copy that place a
// where, and fileFinding's GitHub calls. Routing is by the finding's own two
// booleans and where it points, never by a reading: a yes reading changes the verdict elsewhere, not the route.
const crypto = require('node:crypto');
const path = require('node:path');
const files = require('./files');
const { collapse, codeSpan } = files;
const shapes = require('./shapes');
const { canonicalPath } = require('../issues/blast-radius');
const { canonicalRealpath, lstatType } = require('../path-guard');
const { redactOrWithhold, WITHHELD_TEXT } = require('../walkthrough/redact');
const { neutralize } = require('../driver/events');

// 16 hex characters of the text's sha256: tells two withheld findings apart without showing either.
const fingerprintOf = (t) => crypto.createHash('sha256').update(String(t)).digest('hex').slice(0, 16);

const FINDINGS_FILE = 'findings.json';
const MAX_REPLY_BYTES = 64 * 1024;
// At most this many new issues from one pass: a reply over it holds the item before anything is filed.
const MAX_NEW_FILINGS = 5;
// An issue body stays under this many characters (GitHub refuses one over 65,536): a longer finding is cut in the body.
const MAX_ISSUE_BODY = 60000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The JSON the reply holds, by three rules in order: the last ```json or bare fenced block; else the whole text when it
// parses; else the text from the first line that starts with `{` to the end when that parses (a sentence of prose, then
// the object unfenced). A failed suffix leaves the whole text, so the refusal keeps today's whole-text reason.
// Only the first line-starting `{` is tried, and only to the end of the reply (#6483): a reply holding two candidate
// objects, or prose after its object, must fail rather than have one guessed at, and a suffix that holds both does
// not parse. A `{` inside a sentence or an indented line does not begin a candidate. Never scan for a later candidate.
function jsonText(text) {
  // Fences are lines: an opening line of backticks and an info string, a closing line of backticks alone.
  const blocks = [];
  const lines = text.split(/\r?\n/);
  let open = null;
  for (const line of lines) {
    if (open === null) {
      const m = /^```[ \t]*([A-Za-z0-9_-]*)[ \t]*$/.exec(line);
      if (m) open = { info: m[1].toLowerCase(), lines: [] };
    } else if (/^```[ \t]*$/.test(line)) {
      blocks.push(open);
      open = null;
    } else open.lines.push(line);
  }
  const json = blocks.filter((b) => b.info === 'json' || b.info === '');
  if (json.length > 0) return json[json.length - 1].lines.join('\n').trim();
  const whole = text.trim();
  if (parses(whole)) return whole;
  const start = lines.findIndex((line) => line.startsWith('{'));
  if (start < 0) return whole;
  const suffix = lines.slice(start).join('\n').trim();
  return parses(suffix) ? suffix : whole;
}

function parses(s) {
  try { JSON.parse(s); return true; } catch { return false; }
}

function parseReply(text, { openIds = [] } = {}) {
  if (typeof text !== 'string' || text.trim() === '') return { ok: false, why: 'the reply is empty' };
  if (Buffer.byteLength(text, 'utf8') > MAX_REPLY_BYTES) return { ok: false, why: `the reply is over ${MAX_REPLY_BYTES} bytes` };
  let obj;
  try { obj = JSON.parse(jsonText(text)); } catch (err) { return { ok: false, why: `the reply is not JSON: ${err.message}` }; }
  if (!isObject(obj)) return { ok: false, why: 'the reply must be a JSON object' };
  const readingErrors = shapes.validateReadings(obj.readings);
  if (readingErrors.length > 0) return { ok: false, why: readingErrors.join('; ') };
  if (!Array.isArray(obj.findings)) return { ok: false, why: 'findings must be an array' };
  const findings = [];
  for (const [i, f] of obj.findings.entries()) {
    if (!isObject(f)) return { ok: false, why: `findings[${i}] must be an object` };
    if (typeof f.inside !== 'boolean') return { ok: false, why: `findings[${i}].inside must be a boolean` };
    if (typeof f.ship !== 'boolean') return { ok: false, why: `findings[${i}].ship must be a boolean` };
    if (typeof f.where !== 'string') return { ok: false, why: `findings[${i}].where must be a string` };
    if (typeof f.text !== 'string' || f.text.trim() === '') return { ok: false, why: `findings[${i}].text must be a non-empty string` };
    findings.push({ inside: f.inside, ship: f.ship, where: f.where, text: f.text });
  }
  const verdicts = {};
  if (isObject(obj.verdicts)) {
    for (const [id, v] of Object.entries(obj.verdicts)) {
      if (openIds.includes(id) && (v === 'fixed' || v === 'still open')) verdicts[id] = v;
    }
  }
  // The three readings and nothing else: they ride on an event that leaves this machine, so no other key of the reply goes with them.
  const reading = (r) => ({ yes: r.yes, why: r.why });
  const readings = { instruction: reading(obj.readings.instruction), sensitive: reading(obj.readings.sensitive), asked: obj.readings.asked };
  return { ok: true, reply: { readings, findings, verdicts } };
}

// The path a `+++` header names: git C-quotes a path with odd bytes ("b/sp\303\251c.js"); /dev/null names none.
function newSidePath(raw) {
  let p = raw.replace(/\t.*$/, '');
  if (p.length >= 2 && p.startsWith('"') && p.endsWith('"')) {
    const bytes = [];
    const esc = { a: 7, b: 8, f: 12, v: 11, n: 10, t: 9, r: 13, '"': 34, '\\': 92 };
    const body = p.slice(1, -1);
    for (let i = 0; i < body.length; i += 1) {
      const c = body[i];
      if (c !== '\\') { bytes.push(...Buffer.from(c, 'utf8')); continue; }
      const oct = /^[0-7]{3}/.exec(body.slice(i + 1));
      if (oct) { bytes.push(parseInt(oct[0], 8)); i += 3; } else { i += 1; bytes.push(esc[body[i]] === undefined ? body.charCodeAt(i) : esc[body[i]]); }
    }
    p = Buffer.from(bytes).toString('utf8');
  }
  return p.startsWith('b/') ? canonicalPath(p.slice(2)) : null;
}

// The new-side line ranges of each changed file's hunks, from a unified diff.
function hunksOf(diff) {
  const out = new Map();
  let current = null;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of String(diff).split(/\r?\n/)) {
    if (oldLeft > 0 || newLeft > 0) {
      // Inside a hunk body: count lines, never read a header.
      if (line.startsWith('\\')) continue;
      if (line.startsWith('+')) newLeft -= 1;
      else if (line.startsWith('-')) oldLeft -= 1;
      else { oldLeft -= 1; newLeft -= 1; }
      continue;
    }
    const file = /^\+\+\+ (.+)$/.exec(line);
    if (file) { current = newSidePath(file[1]); continue; }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
    newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
    if (current === null || newLeft === 0) continue;
    const first = Number(hunk[2]);
    if (!out.has(current)) out.set(current, []);
    out.get(current).push([first, first + newLeft - 1]);
  }
  return out;
}

// The working copy's path and its real path, the forms an absolute where can start with (the reviewer's Read takes absolute paths).
const rootsOf = (workDir) => {
  if (!workDir) return [];
  const forms = new Set([workDir, canonicalRealpath(workDir)].filter(Boolean).map((p) => canonicalPath(p).replace(/\/+$/, '')));
  return [...forms].filter((p) => p.length > 1);
};

// A path with the working copy's prefix dropped, as the diff names it; any other path as it is.
const underRoot = (p, roots) => {
  const c = canonicalPath(p);
  const root = roots.find((r) => c.startsWith(`${r}/`));
  return root ? c.slice(root.length + 1) : null;
};

// A where as the diff's path and its line. -> { file, line } | null. The working copy's prefix is dropped, and a diff's
// leading a/ or b/ too, unless the path with it is a changed file or is there in the working copy: a repository can hold
// a real top-level a/ or b/.
const whereOf = (where, { roots = [], hunks = null, workDir = null } = {}) => {
  const m = /^(.+):(\d+)$/.exec(where);
  if (!m) return null;
  const file = underRoot(m[1], roots) || canonicalPath(m[1]);
  const own = !/^[ab]\//.test(file) || (hunks && hunks.has(file))
    || (workDir && lstatType(path.join(workDir, ...file.split('/'))).type !== 'missing');
  return { file: own ? file : file.slice(2), line: Number(m[2]) };
};

// Inside the diff only if the reviewer said so and, where the finding names a line, a hunk holds that line.
function insideOf({ inside, where }, hunks, { workDir } = {}) {
  const at = whereOf(where, { roots: rootsOf(workDir), hunks, workDir });
  if (at === null) return inside;
  const ranges = hunks.get(at.file) || [];
  return inside && ranges.some(([first, last]) => at.line >= first && at.line <= last);
}

// Two wheres name one defect only when both are file:line and equal; a bare path or nothing says too little.
const sameWhere = (a, b, { hunks = null, workDir = null } = {}) => {
  const opts = { roots: rootsOf(workDir), hunks, workDir };
  const x = whereOf(a, opts);
  const y = whereOf(b, opts);
  return x !== null && y !== null && x.file === y.file && x.line === y.line;
};

// The where an issue shows: the path the diff names when the reviewer wrote the working copy's absolute path.
const shownWhere = (where, { workDir } = {}) => {
  const m = /^(.+?)(:\d+)?$/.exec(String(where));
  const rel = m ? underRoot(m[1], rootsOf(workDir)) : null;
  return rel === null ? String(where) : `${rel}${m[2] || ''}`;
};

// A state that names the issue an outside defect was filed as.
const isFiled = (state) => /^filed #\d+$/.test(String(state));

function mergePass(prev, reply, { hunks, worker, workDir }) {
  const findings = ((prev && prev.findings) || []).map((f) => ({ ...f }));
  for (const f of findings) {
    if (f.state !== 'open') continue;
    if (reply.verdicts && reply.verdicts[f.id] === 'fixed') f.state = 'fixed';
  }
  let next = findings.reduce((max, f) => {
    const m = /^f(\d+)$/.exec(f.id);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  const seen = findings.filter((f) => f.state === 'filing' || isFiled(f.state));
  const stillOpen = findings.filter((f) => f.state === 'open');
  for (const raw of reply.findings) {
    const inside = insideOf(raw, hunks, { workDir });
    let state;
    if (raw.ship) state = 'listed';
    else if (inside) {
      // an open finding reported again at its where is that finding: no second entry, so Build is handed it once and
      // the open size counts it once; a where with no line is never a twin
      if (stillOpen.some((f) => sameWhere(f.where, raw.where, { hunks, workDir }))) continue;
      state = 'open';
    } else {
      const twin = seen.find((f) => sameWhere(f.where, raw.where, { hunks, workDir }));
      state = twin ? twin.state : 'filing';
    }
    next += 1;
    const added = { id: `f${next}`, inside, ship: raw.ship, where: raw.where, text: raw.text, state };
    findings.push(added);
    if (state === 'filing' || isFiled(state)) seen.push(added);
  }
  return { v: 1, readings: reply.readings, findings, pass: { worker } };
}

const openFindings = (doc) => ((doc && doc.findings) || []).filter((f) => f.state === 'open');
const openSize = (doc) => openFindings(doc).reduce((sum, f) => sum + f.text.length, 0);
const findingMaterial = (doc) => openFindings(doc).map((f) => ({ read: `${f.id} at ${f.where}`, text: f.text }));

// -> the file's document, or null when there is none. A file that is there but does not parse or has the wrong shape
// throws: read as absent, the next pass would write over the states it holds.
function readFindings(itemDir) {
  const text = files.readText(path.join(itemDir, FINDINGS_FILE));
  if (text === null) return null;
  let doc;
  try { doc = JSON.parse(text); } catch (err) { throw new Error(`the item's ${FINDINGS_FILE} does not parse (${collapse(err.message, 120)})`); }
  const checked = shapes.validateFindings(doc);
  if (!checked.ok) throw new Error(`the item's ${FINDINGS_FILE} is not valid (${collapse(checked.errors.join('; '), 200)})`);
  return doc;
}

function writeFindings(itemDir, doc) {
  const checked = shapes.validateFindings(doc);
  if (!checked.ok) throw new Error(`findings.json is invalid: ${checked.errors.join('; ')}`);
  files.writeJsonAtomic(path.join(itemDir, FINDINGS_FILE), doc);
}

// True when the file is there, valid, and holds no open finding.
function noOpenFinding(itemDir) {
  let doc;
  try { doc = readFindings(itemDir); } catch { return false; }
  return doc !== null && openFindings(doc).length === 0;
}

// The issues a route would create: each `filing` finding, less those at the path:line of an earlier one or of a filed one.
function filingsDue(doc, { hunks = null, workDir = null } = {}) {
  const all = (doc && doc.findings) || [];
  return all.filter((f, i) => f.state === 'filing'
    && !all.some((o, j) => o !== f && (isFiled(o.state) || (o.state === 'filing' && j < i)) && sameWhere(o.where, f.where, { hunks, workDir }))).length;
}

// The marker that makes filing idempotent: it is the body's last line, visible so GitHub's search indexes it, and a restart finds the issue instead of filing again.
// Ids restart from f1 for a new run of an item, so a hit must also hold the finding's text (see fileFinding).
const markerOf = ({ slug, number, id }) => `engine-finding: ${slug}#${number} ${id}`;

const parseJson = (text) => { try { return JSON.parse(text); } catch { return null; } };


// The finding's text as the body shows it: cut, with a line saying so, when the body would be over MAX_ISSUE_BODY.
function shownText(text, room) {
  if (text.length <= room) return text;
  const note = `[The rest of this finding is cut here; the full text is in the engine's ${FINDINGS_FILE} for the item.]`;
  let cut = text.slice(0, Math.max(0, room - note.length - 2));
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}\n\n${note}`;
}

// Files an outside defect as a new issue, once. Looks first (the list covers a restart seconds after a create, the search
// one after more than 100 newer issues), and a failed lookup is a failure, never a create: it could file twice.
// `scrub` names this machine's paths in the reviewer's where and text before either is made public, and the redactor
// replaces a secret-shaped value the reviewer read (or withholds the text whole); a where under `workDir` is shown as the
// diff names it. findings.json keeps the text as the reviewer wrote it: it stays on this machine.
// -> { ok: true, number, found } | { ok: false, detail }.
function fileFinding({ github, slug, number, finding, scrub = (t) => String(t), workDir = null }) {
  const marker = markerOf({ slug, number, id: finding.id });
  const safe = (t) => redactOrWithhold(scrub(t)).text;
  // the lookup below compares this text, the body's own, so a restart finds the issue it filed; a text withheld whole
  // keeps a fingerprint of what the reviewer wrote, or every withheld finding of an item would match the first one filed
  const shownBody = safe(finding.text);
  const withheld = `${shownBody} (fingerprint ${fingerprintOf(finding.text)})\n\n[The full text is in the engine's ${FINDINGS_FILE} for the item.]`;
  // The driver's neutralize, not a list of our own: it removes every reference GitHub would link or backlink (#N, GH-N,
  // owner/repo#N, a bare owner/repo/issues/N path, a URL, a closing keyword), stops @ mentions and escapes a comment
  // opener that would hide the rest of the body. It makes the text one line, which a finding's one paragraph is.
  const text = shownBody === WITHHELD_TEXT ? withheld : neutralize(shownBody);
  const head = [`The engine's reviewer of #${number} found this outside what that item changed.`, '', `Where: ${codeSpan(collapse(safe(shownWhere(finding.where, { workDir })), 300))}`, ''].join('\n');
  const shown = shownText(text, MAX_ISSUE_BODY - head.length - marker.length - 4);
  const lf = (s) => s.replace(/\r\n/g, '\n');
  // The marker must be a whole line (f1 is not f10), and the text is compared with line ends normalised.
  const holds = (body) => lf(body).split('\n').some((l) => l.trim() === marker) && lf(body).includes(lf(shown));
  const hit = (items) => (Array.isArray(items) ? items.find((i) => i && !i.pull_request && typeof i.body === 'string' && holds(i.body)) : null);
  const list = github.api([`repos/${slug}/issues?state=all&sort=created&direction=desc&per_page=100`], 'list issues');
  if (list.failure || list.status) return { ok: false, detail: collapse(`listing issues failed: ${list.error || list.failure || list.status}`, 200) };
  const listed = hit(parseJson(list.stdout));
  if (listed) return { ok: true, number: listed.number, found: true };
  const query = encodeURIComponent(`repo:${slug} in:body "engine-finding: ${slug}#${number} ${finding.id}"`);
  const search = github.api([`search/issues?q=${query}`], 'search issues');
  if (search.failure || search.status) return { ok: false, detail: collapse(`searching issues failed: ${search.error || search.failure || search.status}`, 200) };
  const found = hit((parseJson(search.stdout) || {}).items);
  if (found) return { ok: true, number: found.number, found: true };
  const title = `Seen while reviewing #${number}: ${collapse(text, 80)}`;
  const body = [head, shown, '', marker].join('\n');
  const made = github.api([`repos/${slug}/issues`, '--method', 'POST', '-f', `title=${title}`, '-f', `body=${body}`], 'file an issue');
  if (made.failure || made.status) return { ok: false, detail: collapse(`creating the issue failed: ${made.error || made.failure || made.status}`, 200) };
  const n = (parseJson(made.stdout) || {}).number;
  if (!Number.isInteger(n)) return { ok: false, detail: 'GitHub answered the create without an issue number' };
  return { ok: true, number: n, found: false };
}

module.exports = {
  markerOf, fileFinding, FINDINGS_FILE, MAX_REPLY_BYTES, MAX_NEW_FILINGS, MAX_ISSUE_BODY, parseReply, newSidePath, hunksOf, insideOf, sameWhere, shownWhere,
  isFiled, mergePass, openFindings, openSize, findingMaterial, readFindings, writeFindings, noOpenFinding, filingsDue,
};
