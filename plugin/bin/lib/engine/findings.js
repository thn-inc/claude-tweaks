'use strict';
// The Review step's findings: a reviewer's reply parsed, each finding routed to a state, and the item's
// findings.json written and read. Pure apart from the two file functions. Routing is by the finding's own two
// booleans and where it points, never by a reading: a yes reading changes the verdict elsewhere, not the route.
const path = require('node:path');
const files = require('./files');
const shapes = require('./shapes');
const { canonicalPath } = require('../issues/blast-radius');

const FINDINGS_FILE = 'findings.json';
const MAX_REPLY_BYTES = 64 * 1024;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The JSON the reply holds: the last fenced block when there is one, else the whole text.
function jsonText(text) {
  const fences = [...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/g)];
  return fences.length > 0 ? fences[fences.length - 1][1].trim() : text.trim();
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
  return { ok: true, reply: { readings: obj.readings, findings, verdicts } };
}

// The new-side line ranges of each changed file's hunks, from a unified diff.
function hunksOf(diff) {
  const out = new Map();
  let current = null;
  for (const line of String(diff).split(/\r?\n/)) {
    const file = /^\+\+\+ b\/(.+)$/.exec(line);
    if (file) { current = canonicalPath(file[1]); continue; }
    if (line.startsWith('--- ') || line.startsWith('+++ ')) { if (line.startsWith('+++ ')) current = null; continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || current === null) continue;
    const first = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count === 0) continue;
    if (!out.has(current)) out.set(current, []);
    out.get(current).push([first, first + count - 1]);
  }
  return out;
}

const whereOf = (where) => {
  const m = /^(.+):(\d+)$/.exec(where);
  return m ? { file: canonicalPath(m[1]), line: Number(m[2]) } : null;
};

// Inside the diff only if the reviewer said so and, where the finding names a line, a hunk holds that line.
function insideOf({ inside, where }, hunks) {
  const at = whereOf(where);
  if (at === null) return inside;
  const ranges = hunks.get(at.file) || [];
  return inside && ranges.some(([first, last]) => at.line >= first && at.line <= last);
}

const sameWhere = (a, b) => {
  const x = whereOf(a);
  const y = whereOf(b);
  return x && y ? x.file === y.file && x.line === y.line : a === b;
};

function mergePass(prev, reply, { hunks, worker }) {
  const findings = ((prev && prev.findings) || []).map((f) => ({ ...f }));
  for (const f of findings) {
    if (f.state !== 'open') continue;
    if (reply.verdicts && reply.verdicts[f.id] === 'fixed') f.state = 'fixed';
  }
  let next = findings.reduce((max, f) => {
    const m = /^f(\d+)$/.exec(f.id);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  const seen = findings.filter((f) => f.state === 'filing' || /^filed #\d+$/.test(f.state));
  for (const raw of reply.findings) {
    const inside = insideOf(raw, hunks);
    let state;
    if (inside) state = raw.ship ? 'listed' : 'open';
    else if (raw.ship) state = 'listed';
    else {
      const twin = seen.find((f) => sameWhere(f.where, raw.where));
      state = twin ? twin.state : 'filing';
    }
    next += 1;
    const added = { id: `f${next}`, inside, ship: raw.ship, where: raw.where, text: raw.text, state };
    findings.push(added);
    if (state === 'filing' || /^filed #\d+$/.test(state)) seen.push(added);
  }
  return { v: 1, readings: reply.readings, findings, pass: { worker } };
}

const openFindings = (doc) => ((doc && doc.findings) || []).filter((f) => f.state === 'open');
const openSize = (doc) => openFindings(doc).reduce((sum, f) => sum + f.text.length, 0);
const findingMaterial = (doc) => openFindings(doc).map((f) => ({ read: `${f.id} at ${f.where}`, text: f.text }));

function readFindings(itemDir) {
  const text = files.readText(path.join(itemDir, FINDINGS_FILE));
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function writeFindings(itemDir, doc) {
  const checked = shapes.validateFindings(doc);
  if (!checked.ok) throw new Error(`findings.json is invalid: ${checked.errors.join('; ')}`);
  files.writeJsonAtomic(path.join(itemDir, FINDINGS_FILE), doc);
}

// True when the file is there, valid, and holds no open finding.
function noOpenFinding(itemDir) {
  const doc = readFindings(itemDir);
  return doc !== null && shapes.validateFindings(doc).ok && openFindings(doc).length === 0;
}

module.exports = {
  FINDINGS_FILE, MAX_REPLY_BYTES, parseReply, hunksOf, insideOf, mergePass,
  openFindings, openSize, findingMaterial, readFindings, writeFindings, noOpenFinding,
};
