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
  const keyComment = { status: 'unparseable', reason: 'covers: the key line holds a # comment, which covers: does not read' };
  if (rest.startsWith('#')) return keyComment;
  let entries;
  if (rest === '') {
    entries = [];
    for (let i = keyIdx[0] + 1; i < fm.length; i += 1) {
      const item = fm[i].trimStart();
      // A blank or `#` comment line is legal inside a YAML sequence: skipped, so it
      // never ends the list early and silently drops the globs after it.
      if (item === '' || item.startsWith('#')) continue;
      if (item !== '-' && !item.startsWith('- ') && !item.startsWith('-\t')) break;
      entries.push(item.slice(1).trim());
    }
  } else if (rest.startsWith('[')) {
    if (!rest.endsWith(']')) {
      // A list closed before a trailing comment is a comment, not an unclosed list.
      const close = rest.lastIndexOf(']');
      if (close > 0 && rest.slice(close + 1).trimStart().startsWith('#')) return keyComment;
      return { status: 'unparseable', reason: 'covers: inline list is not closed' };
    }
    const inner = rest.slice(1, -1);
    entries = inner.trim() === '' ? [] : splitInline(inner);
  } else {
    return { status: 'unparseable', reason: 'covers: is not a list' };
  }
  if (entries.length === 0) return { status: 'unparseable', reason: 'covers: is an empty list' };
  const globs = [];
  for (const entry of entries) {
    const g = unquote(entry);
    if (g.reason) return { status: 'unparseable', reason: g.reason };
    if (g.glob === '') return { status: 'unparseable', reason: 'covers: has an empty entry' };
    globs.push(g.glob);
  }
  return { status: 'ok', globs };
}

// An inline list's entries, split at each comma outside quotes, so a quoted
// comma stays in its entry and is refused there as a comma, never split into
// two halves that each match nothing.
function splitInline(inner) {
  const entries = [];
  let start = 0;
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote !== null) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ',') { entries.push(inner.slice(start, i).trim()); start = i + 1; }
  }
  entries.push(inner.slice(start).trim());
  return entries;
}

// One entry -> { glob } or { reason }. An entry no glob could match is refused
// rather than kept (#6749 final review I2): one that still starts or ends with a
// quote once unquoted, one holding an unquoted YAML ` #` comment, and one using
// `{`, `}`, `,` or `?` (globToRegExp, issues/blast-radius.js, has no brace
// grammar and reads `?` as a literal), and one starting `/` or `./` (changed
// files are matched as repo-relative paths, which never start that way). Kept,
// each would match nothing and drop its file silently: neither matched nor
// uncovered. tests/bin-lib/design-decisions/index.test.js pins each refused form
// against globToRegExp, so a grammar change there fails here.
const QUOTE_REASON = 'covers: an entry has an unclosed or stray quote';
const COMMENT_REASON = 'covers: an entry holds a # comment, which covers: does not read';
const BRACE_REASON = 'covers: an entry uses {, } or a comma, which covers: globs do not support';
const QMARK_REASON = 'covers: an entry uses ?, which covers: globs read as a literal character';
const ANCHOR_REASON = 'covers: an entry starts with / or ./ — covers: globs are repo-relative';

function unquote(entry) {
  const q = entry[0];
  let glob = entry;
  if (q === '"' || q === "'") {
    const close = entry.indexOf(q, 1);
    if (close === -1) return { reason: QUOTE_REASON };
    const after = entry.slice(close + 1);
    if (after !== '') return { reason: /^[ \t]+#/.test(after) ? COMMENT_REASON : QUOTE_REASON };
    glob = entry.slice(1, close).trim();
  } else {
    if (/(?:^|[ \t])#/.test(entry)) return { reason: COMMENT_REASON };
    if (entry.endsWith('"') || entry.endsWith("'")) return { reason: QUOTE_REASON };
  }
  if (/[{},]/.test(glob)) return { reason: BRACE_REASON };
  if (glob.includes('?')) return { reason: QMARK_REASON };
  if (glob.startsWith('/') || glob.startsWith('./')) return { reason: ANCHOR_REASON };
  return { glob };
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

// Names that say which framework or source root a file sits in, not which
// surface it is: route-file stems (SvelteKit, Next, Nuxt, Remix, Astro, Deno
// and Rust module entry points) and the source roots those files sit directly
// under. Probing one would match every section that mentions the convention
// (#6749 final review I1: `src/routes/checkout/+page.svelte` matched a Cart
// section that cited `+page.svelte`, and never Checkout).
const GENERIC_NAMES = new Set([
  '+page', '+layout', '+server', '+error', 'page', 'layout', 'index', 'route', 'default', 'loading',
  'error', 'template', '_app', '_layout', '_document', '_index', 'main', 'mod',
  'src', 'app', 'lib', 'routes', 'pages', 'components',
]);

// Generic: in GENERIC_NAMES (whole, or up to its first '.', so `+page.server`
// is `+page`'s), or two characters or fewer.
function isGenericName(name) {
  const lower = name.toLowerCase();
  return lower.length <= 2 || GENERIC_NAMES.has(lower) || GENERIC_NAMES.has(lower.split('.')[0]);
}

// The word a changed path is probed by: its basename stem, or — when the stem
// is generic — the nearest ancestor directory that is not, skipping route-group
// `(…)` and dynamic `[…]` segments. null when no such name exists (the path
// probe alone then applies). Lowercased: stems compare case-insensitively.
function stemProbe(rel) {
  const { dir, name } = path.posix.parse(rel);
  if (!isGenericName(name)) return name.toLowerCase();
  const segments = dir === '' ? [] : dir.split('/');
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i];
    const wrapped = (seg.startsWith('(') && seg.endsWith(')')) || (seg.startsWith('[') && seg.endsWith(']'));
    if (!wrapped && !isGenericName(seg)) return seg.toLowerCase();
  }
  return null;
}

// text, changed repo-relative POSIX paths -> the frontmatter range, the
// sections naming a changed file (through its subsections when its title names it), the
// full heading outline, and the long lines a Read of those ranges would
// truncate. Line numbers are 1-based, inclusive.
function excerptOf(text, changedRel) {
  // A blank entry's empty path and stem would match every section.
  const rels = changedRel.filter((rel) => rel.trim() !== '');
  const { lines, count } = splitLines(text);
  const split = splitFrontmatterFence(text);
  // splitFrontmatterFence returns the lines between the fences, so the range
  // adds two: the opening `---` (line 1) and the closing one.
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

  // Each heading's subtree end: the line before the next heading of the same or
  // a shallower level, else the last line. One pass with a stack.
  const subtreeEnd = outline.map(() => count);
  const open = [];
  outline.forEach((h, i) => {
    while (open.length && outline[open[open.length - 1]].level >= h.level) subtreeEnd[open.pop()] = h.start - 1;
    open.push(i);
  });

  // A heading is matched by its own lines (heading to next heading). Only one
  // whose title line itself names a changed file runs through its subtree; one
  // matched by body text alone sends just its own lines, so a top `# Design
  // System` whose intro names the surface never sends the whole file (#6749
  // re-review N1). A matched heading inside the last range sent is a descendant
  // of it (subtrees nest or are disjoint) and folds into it, adding its changed
  // files, so no line is sent twice.
  const probes = rels.map((rel) => ({ rel, stem: stemProbe(rel) }));
  const names = (text, lower) => ({ rel, stem }) => text.includes(rel) || (stem !== null && hasBoundedStem(lower, stem));
  const sections = [];
  outline.forEach(({ heading, start, end }, i) => {
    const body = lines.slice(start - 1, end).join('\n');
    const matchedBy = probes.filter(names(body, body.toLowerCase())).map(({ rel }) => rel);
    if (!matchedBy.length) return;
    const last = sections[sections.length - 1];
    if (last && start <= last.end) {
      for (const rel of matchedBy) if (!last.matchedBy.includes(rel)) last.matchedBy.push(rel);
      return;
    }
    const title = lines[start - 1];
    const byTitle = probes.some(names(title, title.toLowerCase()));
    sections.push({ heading, start, end: byTitle ? subtreeEnd[i] : end, matchedBy });
  });

  // A file with no heading at all — the JSON sidecar, or heading-less markdown —
  // has no section to match, and an empty excerpt would tell the critic to read
  // nothing (#6749 review). Its whole length after the frontmatter is sent
  // instead, as Read-sized pages, with matchedBy empty: no section names a file.
  if (outline.length === 0) {
    const first = frontmatter ? frontmatter[1] + 1 : 1;
    for (let start = first; start <= count; start += READ_LINE_CAP) {
      const end = Math.min(count, start + READ_LINE_CAP - 1);
      sections.push({ heading: `no headings: lines ${start}-${end}`, start, end, matchedBy: [] });
    }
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
    // Both spellings of the root: an absolute entry may carry the symlinked form
    // (`/tmp/…`) or the real one (`/private/tmp/…`). Dropping either would send
    // an in-root file to changedOutsideRoot, where it matches nothing.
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
    return { text: buf.toString('utf8'), bytes: buf.length, real: leaf.path };
  }

  function partOf(role, abs, rel, { text, bytes }, extra = {}) {
    const m = measure(text, bytes);
    const part = { role, path: abs, rel, status: 'ok', ...m };
    if (m.delivery === 'excerpts') part.excerpt = excerptOf(text, changed);
    return Object.assign(part, extra);
  }

  // The first candidate that reads; one that exists but will not read is
  // recorded as unreadable on the way past.
  let designReal = null;
  for (const candidate of DESIGN_MD_CANDIDATES) {
    const abs = path.join(rootAbs, candidate);
    const rel = relativeDisplayId(rootAbs, abs);
    const read = readInside('design', abs, rel);
    if (read) { parts.push(partOf('design', abs, rel, read)); designReal = read.real; break; }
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
      const abs = path.join(dirAbs, name);
      // The DESIGN.md part itself (`design-decisions-dir: docs/design` holds
      // docs/design/DESIGN.md) is no scoped file: skipped, and not counted.
      const leaf = designReal === null ? null : resolveLeaf(abs, { fsImpl });
      if (leaf && leaf.state === 'resolved' && leaf.path === designReal) continue;
      dirInfo.scanned += 1;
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
