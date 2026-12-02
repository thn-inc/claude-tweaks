// bin/lib/design-session/part-check.js — the part check of /claude-tweaks:design:
// the brief a fresh reader gets to compare drafted part bodies with the
// storyboard, the design and each other, and the validation of its reply.
// Pure over its inputs (plus the session folder for the brief); nothing here
// decides what a finding means, it only keeps a reader's reply honest.
'use strict';

const fs = require('fs');
const path = require('path');
const { splitLines } = require('./notes');
const { readBlocks, withoutDecisions, namedStoryboard, readLeaf, symlinkRefusal } = require('./brief');
const { fencedLineMask } = require('../markdown-blocks');

const ATX_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const STATUS_LINE_RE = /^STATUS: (DONE|DONE_WITH_CONCERNS|NEEDS_CONTEXT|BLOCKED)$/;
const KEYS = ['PART', 'AGAINST', 'WHERE', 'PART-SAYS', 'SOURCE-SAYS', 'SETTLE'];
const AGAINST = ['storyboard', 'design', 'part'];
const SETTLE = ['source', 'decision'];

const refuse = (reason, detail) => ({ ok: false, reason, detail });
// CommonMark closing sequence: a trailing # run counts only after whitespace
// (or when it is the whole text), so `Using C#` keeps its #.
const headingText = (s) => s.trim().replace(/^#+$/, '').replace(/[ \t]+#+$/, '').trim();
const normalize = (s) => headingText(s.trim().replace(/^#+/, '')).replace(/\s+/g, ' ').toLowerCase();

// [{ level, text }] for every ATX heading outside a fenced block.
function atxHeadings(text) {
  const lines = splitLines(text);
  const fenced = fencedLineMask(lines);
  const out = [];
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const m = ATX_RE.exec(line);
    if (m) out.push({ level: m[1].length, text: headingText(m[2]) });
  });
  return out;
}

const storyboardHeadings = (text) => atxHeadings(text).map((h) => h.text);
const designSections = (text) => atxHeadings(text).filter((h) => h.level === 2).map((h) => h.text);

// -> { ok: true, text } | { ok: false, reason, detail }
function composePartCheckBrief({ folder, units, briefsText }, fsImpl = fs) {
  const blocks = readBlocks(briefsText);
  if (!blocks.has('part-check')) throw new Error("reader-briefs.md has no 'part-check' block");
  const designFile = readLeaf(path.join(folder, 'design.md'), fsImpl);
  if (designFile.state === 'symlink') return symlinkRefusal('design.md');
  if (designFile.state !== 'ok') return refuse('no-frame', 'design.md is missing or not a regular file');
  if (!units.some((u) => !u.filed)) return refuse('no-parts', 'every unit is already filed; there is no part to check');
  const board = namedStoryboard(folder, designFile.text, fsImpl);
  if (!board.ok) return board;
  const sections = units.map((u) => {
    const head = u.filed ? `### Part: ${u.name} (filed as ${u.filed} — read-only)` : `### Part: ${u.name}`;
    return `${head}\n\n${String(u.body).trim()}`;
  });
  return {
    ok: true,
    text: [blocks.get('part-check'), withoutDecisions(designFile.text), board.text, ...sections].join('\n\n'),
  };
}

// One finding block's lines -> { finding, problems }. A shape error (wrong key,
// order or count) yields finding null; a bad value keeps the finding and
// problems say why.
function readFinding(lines, ctx) {
  const rest = lines.slice(1);
  const bad = rest.findIndex((l, i) => i >= KEYS.length || !l.startsWith(`${KEYS[i]}:`));
  if (bad !== -1 || rest.length !== KEYS.length) {
    const at = bad === -1 ? rest.length : bad;
    const why = at >= KEYS.length ? 'text after SETTLE' : `expected a ${KEYS[at]}: line`;
    return { finding: null, problems: [`finding "${(rest[0] || '').slice(0, 40)}": ${why}`] };
  }
  const v = Object.fromEntries(KEYS.map((k, i) => [k, rest[i].slice(k.length + 1).trim()]));
  const label = `finding on "${v.PART}"`;
  const problems = [];
  if (!ctx.parts.includes(v.PART)) problems.push(`${label}: PART is not one of the parts`);
  else if (ctx.filedParts.includes(v.PART)) problems.push(`${label}: PART is filed and read-only`);
  if (!AGAINST.includes(v.AGAINST)) problems.push(`${label}: AGAINST '${v.AGAINST}' is not storyboard, design or part`);
  if (!SETTLE.includes(v.SETTLE)) problems.push(`${label}: SETTLE '${v.SETTLE}' is not source or decision`);

  const where = normalize(v.WHERE);
  const known = (list) => list.some((h) => normalize(h) === where);
  let whereChecked = true;
  if (v.AGAINST === 'storyboard') {
    if (ctx.storyboard.headings === null) whereChecked = false;
    else if (!known(ctx.storyboard.headings)) problems.push(`${label}: WHERE '${v.WHERE}' is not a storyboard heading`);
  } else if (v.AGAINST === 'design') {
    if (!known(ctx.designSections)) problems.push(`${label}: WHERE '${v.WHERE}' is not a design.md section`);
  } else if (v.AGAINST === 'part') {
    if (!ctx.parts.includes(v.WHERE.trim())) problems.push(`${label}: WHERE '${v.WHERE}' is not one of the parts`);
    else if (v.WHERE.trim() === v.PART) problems.push(`${label}: WHERE names the finding's own part`);
  }
  return {
    finding: {
      part: v.PART, against: v.AGAINST, where: v.WHERE, partSays: v['PART-SAYS'], sourceSays: v['SOURCE-SAYS'], settle: v.SETTLE, whereChecked,
    },
    problems,
  };
}

// -> { ok, status, findings, malformed }
function parsePartCheckReply(text, ctx) {
  const malformed = [];
  const findings = [];
  const lines = splitLines(text).map((l) => l.trimEnd());
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  const m = end > 0 ? STATUS_LINE_RE.exec(lines[end - 1]) : null;
  const status = m ? m[1] : null;
  if (!m) malformed.push('the reply does not end with a STATUS: line');
  const body = lines.slice(0, m ? end - 1 : end);

  const blocks = [];
  let cur = [];
  for (const l of body) {
    if (l.trim()) cur.push(l);
    else if (cur.length) { blocks.push(cur); cur = []; }
  }
  if (cur.length) blocks.push(cur);

  let noFindings = false;
  for (const b of blocks) {
    if (b.length === 1 && b[0] === 'NO FINDINGS') noFindings = true;
    else if (b[0] === 'FINDING') {
      const r = readFinding(b, ctx);
      if (r.finding) findings.push(r.finding);
      malformed.push(...r.problems);
    } else malformed.push(`text outside the format: "${b[0].slice(0, 40)}"`);
  }
  if (noFindings && blocks.length > 1) malformed.push('NO FINDINGS beside other text');
  if (!noFindings && !findings.length && !malformed.length) malformed.push('the reply holds neither findings nor NO FINDINGS');
  return { ok: malformed.length === 0 && status !== null, status, findings, malformed };
}

module.exports = { storyboardHeadings, designSections, composePartCheckBrief, parsePartCheckReply };
