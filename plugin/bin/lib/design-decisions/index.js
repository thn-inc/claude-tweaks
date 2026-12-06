'use strict';

// The decisions layer of /design-wrapper review (#6749): which design-decision
// files a review reads, and whether each is read whole or as excerpts.
//
// The layer is DESIGN.md (the first of DESIGN_MD_CANDIDATES that exists), the
// Impeccable sidecar, and every scoped decision file in the project-declared
// directory whose `covers:` globs match a changed file. A scoped file whose
// covers: is missing or unparseable is reported as uncovered, never read as
// "covers everything"; a file that exists but will not read is reported as
// unreadable, never as absent. Pure apart from reading the files: the policy
// value arrives as `decisionsDir` (bin/design-decisions.js reads it).

const fs = require('fs');
const path = require('path');
const { RAIL_BYTES, READ_LINE_CAP, READ_LINE_CHAR_CAP } = require('../skill-audit/budgets');
const { fencedLineMask } = require('../markdown-blocks');
const { splitFrontmatterFence } = require('../health-core/frontmatter-list');
const { globToRegExp } = require('../issues/blast-radius');
const { resolveLeaf, lstatType, canonicalRealpath, isAncestorOrSelf } = require('../path-guard');
const { relativeDisplayId } = require('../shared-primitives');

// Read's 25,000-token cap × 2.1 B/token (budgets.js's calibration) is
// RAIL_BYTES. Read also returns at most 2,000 lines per call and truncates any
// line past 2,000 characters, so a byte-only budget misses the long-line case
// #6749's reporter hit: delivery is `full` only under all three.
const FULL_READ_MAX_BYTES = RAIL_BYTES;
const DESIGN_MD_CANDIDATES = ['DESIGN.md', 'docs/design/DESIGN.md', 'docs/DESIGN.md'];
const SIDECAR_REL = '.impeccable/design.json';

// ATX headings only. The text group is `\S.*` trimmed afterwards, never a
// trailing `[ \t]*$` group, which backtracks quadratically on a long run of
// spaces (perf/design-decisions-linearity.test.js).
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;

// Lines of `text` with each line's trailing '\r' removed, and the line count
// (skill-audit/rail.js's lineCount rule: a final '\n' ends the last line).
function splitLines(text) {
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const count = text === '' ? 0 : lines.length - (text.endsWith('\n') ? 1 : 0);
  return { lines, count };
}

// -> { status: 'ok', globs } | { status: 'missing'|'unparseable', reason }
function parseCovers(content) {
  const split = splitFrontmatterFence(content);
  if (!split) return { status: 'missing', reason: 'no frontmatter' };
  const fm = split.frontmatter;
  const keyIdx = [];
  fm.forEach((line, i) => { if (line.startsWith('covers:')) keyIdx.push(i); });
  if (keyIdx.length === 0) return { status: 'missing', reason: 'no covers: key' };
  if (keyIdx.length > 1) return { status: 'unparseable', reason: 'covers: appears more than once' };

  const rest = fm[keyIdx[0]].slice('covers:'.length).trim();
  let entries;
  if (rest === '') {
    entries = [];
    for (let i = keyIdx[0] + 1; i < fm.length; i += 1) {
      const item = fm[i].trimStart();
      if (item !== '-' && !item.startsWith('- ') && !item.startsWith('-\t')) break;
      entries.push(item.slice(1).trim());
    }
  } else if (rest.startsWith('[')) {
    if (!rest.endsWith(']')) return { status: 'unparseable', reason: 'covers: inline list is not closed' };
    const inner = rest.slice(1, -1);
    entries = inner.trim() === '' ? [] : inner.split(',').map((e) => e.trim());
  } else {
    return { status: 'unparseable', reason: 'covers: is not a list' };
  }
  if (entries.length === 0) return { status: 'unparseable', reason: 'covers: is an empty list' };
  const globs = entries.map(unquote);
  if (globs.some((g) => g === '')) return { status: 'unparseable', reason: 'covers: has an empty entry' };
  return { status: 'ok', globs };
}

function unquote(entry) {
  const q = entry[0];
  if (entry.length >= 2 && (q === '"' || q === "'") && entry.endsWith(q)) return entry.slice(1, -1).trim();
  return entry;
}

// -> { bytes, lines, longestLine, delivery }. `bytes` is the raw buffer length;
// lines and longestLine are measured on the CRLF-normalized text.
function measure(text, bytes) {
  const { lines, count } = splitLines(text);
  let longestLine = 0;
  for (const line of lines) if (line.length > longestLine) longestLine = line.length;
  const full = bytes <= FULL_READ_MAX_BYTES && count <= READ_LINE_CAP && longestLine <= READ_LINE_CHAR_CAP;
  return { bytes, lines: count, longestLine, delivery: full ? 'full' : 'excerpts' };
}

function isWordChar(ch) {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

// The stem (basename minus its last extension) occurs in `lowerText` with no
// word character on either side. An indexOf loop, no regex built from the stem.
function hasBoundedStem(lowerText, stem) {
  let from = 0;
  for (;;) {
    const i = lowerText.indexOf(stem, from);
    if (i === -1) return false;
    if (!isWordChar(lowerText[i - 1]) && !isWordChar(lowerText[i + stem.length])) return true;
    from = i + 1;
  }
}

// text, changed repo-relative POSIX paths -> the frontmatter range, the leaf
// sections naming a changed file, the full heading outline, and the long lines
// a Read of those ranges would truncate. Line numbers are 1-based, inclusive.
function excerptOf(text, changedRel) {
  // A blank entry's empty path and stem would match every section.
  const rels = changedRel.filter((rel) => rel.trim() !== '');
  const { lines, count } = splitLines(text);
  const split = splitFrontmatterFence(text);
  const frontmatter = split ? [1, split.frontmatter.length + 2] : null;
  const fenced = fencedLineMask(lines);

  const outline = [];
  for (let i = 0; i < count; i += 1) {
    const n = i + 1;
    if (fenced[i] || (frontmatter && n <= frontmatter[1])) continue;
    const m = HEADING_RE.exec(lines[i]);
    if (!m) continue;
    if (outline.length) outline[outline.length - 1].end = n - 1;
    outline.push({ level: m[1].length, heading: m[2].trim(), start: n, end: count });
  }

  const probes = rels.map((rel) => ({ rel, stem: path.posix.parse(rel).name.toLowerCase() }));
  const sections = [];
  for (const { heading, start, end } of outline) {
    const body = lines.slice(start - 1, end).join('\n');
    const lower = body.toLowerCase();
    const matchedBy = probes
      .filter(({ rel, stem }) => body.includes(rel) || hasBoundedStem(lower, stem))
      .map(({ rel }) => rel);
    if (matchedBy.length) sections.push({ heading, start, end, matchedBy });
  }

  const longLines = [];
  const ranges = [...(frontmatter ? [frontmatter] : []), ...sections.map((s) => [s.start, s.end])];
  for (const [start, end] of ranges) {
    for (let n = start; n <= end; n += 1) if (lines[n - 1].length > READ_LINE_CHAR_CAP) longLines.push(n);
  }
  longLines.sort((a, b) => a - b);

  return { frontmatter, sections, outline, longLines };
}

// Every reason has one shape, `CODE: detail`: an OS error's own code (EACCES,
// EISDIR, ENOENT, …) when one exists, else DANGLING, OUTSIDE_ROOT, NOT_A_FILE or
// NOT_A_DIRECTORY, and EUNKNOWN for a failure that carries no code.
function reasonOf(code, detail) {
  return `${code}: ${detail}`;
}

function leafFailure(leaf) {
  if (leaf.state === 'dangling') return reasonOf('DANGLING', 'symlink target does not resolve');
  return reasonOf(leaf.code || 'EUNKNOWN', `path does not resolve (${leaf.state})`);
}

function errorReason(err) {
  const code = (err && err.code) || 'EUNKNOWN';
  const message = String((err && err.message) || err);
  return reasonOf(code, message.startsWith(`${code}: `) ? message.slice(code.length + 2) : message);
}

// ({ root, changedFiles, decisionsDir }, { fsImpl }) -> Layer (see the tests and #6749's spec).
function resolveDecisionsLayer({ root, changedFiles, decisionsDir }, { fsImpl = fs } = {}) {
  const rootAbs = path.resolve(root);
  const rootReal = canonicalRealpath(rootAbs, { fsImpl });
  if (rootReal === null) throw new Error(`design-decisions: root does not resolve: ${rootAbs}`);

  // Changed files: a blank entry is dropped first — its empty path and stem
  // would otherwise match every section and every glob (plan review, #6749).
  const changed = [];
  const changedOutsideRoot = [];
  for (const raw of changedFiles) {
    const entry = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (entry.trim() === '') continue;
    const abs = path.resolve(rootAbs, entry);
    const base = [rootAbs, rootReal].find((r) => isAncestorOrSelf(r, abs));
    const rel = base === undefined ? '' : relativeDisplayId(base, abs);
    // The root itself is no file inside it, so it goes with the outside entries.
    if (rel === '') { changedOutsideRoot.push(entry); continue; }
    if (!changed.includes(rel)) changed.push(rel);
  }

  const parts = [];
  const uncovered = [];
  const unreadable = [];

  // -> { text, bytes } or null, after recording why a present file will not read.
  function readInside(role, abs, rel) {
    const leaf = resolveLeaf(abs, { fsImpl });
    if (leaf.state === 'missing') return null;
    const fail = (reason) => { unreadable.push({ role, rel, path: abs, reason }); return null; };
    if (leaf.state !== 'resolved') return fail(leafFailure(leaf));
    if (!isAncestorOrSelf(rootReal, leaf.path)) return fail(reasonOf('OUTSIDE_ROOT', `resolves to ${leaf.path}`));
    // Typed before reading: a FIFO or socket would block the read. A directory
    // is left to the read, which fails with its own EISDIR.
    const type = lstatType(leaf.path, { fsImpl }).type;
    if (type !== 'file' && type !== 'directory') return fail(reasonOf('NOT_A_FILE', `entry type is ${type}, not a regular file`));
    let buf;
    try {
      buf = fsImpl.readFileSync(leaf.path); // the path just type-checked, never `abs` re-resolved
    } catch (err) {
      return fail(errorReason(err));
    }
    return { text: buf.toString('utf8'), bytes: buf.length };
  }

  function partOf(role, abs, rel, { text, bytes }, extra = {}) {
    const m = measure(text, bytes);
    const part = { role, path: abs, rel, status: 'ok', ...m };
    if (m.delivery === 'excerpts') part.excerpt = excerptOf(text, changed);
    return Object.assign(part, extra);
  }

  // The first candidate that reads; one that exists but will not read is
  // recorded as unreadable on the way past.
  for (const candidate of DESIGN_MD_CANDIDATES) {
    const abs = path.join(rootAbs, candidate);
    const rel = relativeDisplayId(rootAbs, abs);
    const read = readInside('design', abs, rel);
    if (read) { parts.push(partOf('design', abs, rel, read)); break; }
  }

  const sidecarAbs = path.join(rootAbs, SIDECAR_REL);
  const sidecarRel = relativeDisplayId(rootAbs, sidecarAbs);
  const sidecar = readInside('sidecar', sidecarAbs, sidecarRel);
  if (sidecar) parts.push(partOf('sidecar', sidecarAbs, sidecarRel, sidecar));

  const dirInfo = { value: decisionsDir === undefined ? null : decisionsDir, status: 'unset', scanned: 0 };
  if (decisionsDir !== null && decisionsDir !== undefined && decisionsDir !== '') {
    const dirAbs = path.join(rootAbs, decisionsDir); // root-relative, as the policy key is
    const names = listDecisionsDir(dirAbs, rootReal, fsImpl, dirInfo);
    for (const name of names) {
      dirInfo.scanned += 1;
      const abs = path.join(dirAbs, name);
      const rel = relativeDisplayId(rootAbs, abs);
      const read = readInside('scoped', abs, rel);
      if (!read) continue;
      const covers = parseCovers(read.text);
      if (covers.status !== 'ok') { uncovered.push({ rel, reason: covers.reason }); continue; }
      const regexes = covers.globs.map((g) => globToRegExp(g));
      const matched = changed.filter((c) => regexes.some((re) => re.test(c)));
      if (matched.length) parts.push(partOf('scoped', abs, rel, read, { covers: covers.globs, matched }));
    }
  }

  return {
    decisionsDir: dirInfo,
    parts,
    uncovered,
    unreadable,
    changedOutsideRoot,
    totals: { files: parts.length, bytes: parts.reduce((sum, p) => sum + p.bytes, 0) },
  };
}

// The sorted `*.md` names in the decisions directory, setting dirInfo's status
// (and reason) — [] for any status but 'ok'.
function listDecisionsDir(dirAbs, rootReal, fsImpl, dirInfo) {
  const set = (status, reason) => { dirInfo.status = status; if (reason) dirInfo.reason = reason; return []; };
  const leaf = resolveLeaf(dirAbs, { fsImpl });
  if (leaf.state === 'missing') return set('missing', reasonOf(leaf.code, 'no such directory'));
  if (leaf.state !== 'resolved') return set('unreadable', leafFailure(leaf));
  if (!isAncestorOrSelf(rootReal, leaf.path)) return set('outside-root', reasonOf('OUTSIDE_ROOT', `resolves to ${leaf.path}`));
  const { type } = lstatType(leaf.path, { fsImpl });
  if (type !== 'directory') return set('not-a-directory', reasonOf('NOT_A_DIRECTORY', `entry type is ${type}`));
  let names;
  try {
    names = fsImpl.readdirSync(leaf.path);
  } catch (err) {
    return set('unreadable', errorReason(err));
  }
  dirInfo.status = 'ok';
  return names.filter((n) => n.endsWith('.md')).sort();
}

module.exports = {
  FULL_READ_MAX_BYTES,
  DESIGN_MD_CANDIDATES,
  SIDECAR_REL,
  parseCovers,
  measure,
  excerptOf,
  resolveDecisionsLayer,
};
