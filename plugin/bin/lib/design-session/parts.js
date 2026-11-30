// bin/lib/design-session/parts.js — the one definition of a /claude-tweaks:design
// order's parts: the `## Parts` table, the `## Approval` status line and the
// digest it carries, the worth-it measure, and the cross-repository filing
// plan. Skill prose cites this header; it never restates the grammar. No I/O.
//
// `## Parts` sits in design.md after `## Builder check` and before
// `## Decisions`. It holds a `Status:` line, the parts table, and an
// `Estimate:` line (estimate().line). The table's header row is exactly
// TABLE_HEADER, in that order, followed by a separator row; the table is the
// first run of `|` lines in the section outside a fence. Each data row:
//   - `#`: 1-based and consecutive (row N holds N).
//   - Part: non-empty, unique by unitSlug, and never slugging to `parent`.
//   - Size: one of SIZES (the repository's own size labels).
//   - Repository: `owner/name`.
//   - Waits for: `—` (or empty) for none, else comma-separated entries, each a
//     Part name from an earlier row, an `owner/name#N`, or a `#N`.
//   - Issue: ignored by the approval; written only by markFiled. A filed part's
//     mark is `owner/name#N` (N the issue number, or the record id under
//     `work-backend: local-files`); a part this run did not file is marked
//     `left for owner/name`. A part marked `owner/name#N` is filed and is never
//     filed or re-marked again; `left for …` counts as marked, not as filed,
//     except in the run of the repository it names, where it is still to file.
//     The cell is empty, `—`, or a mark naming the row's own Repository
//     (`{Repository}#N` or `left for {Repository}`); anything else (`#7001`,
//     `TBD`, a mark naming another repository) is a row error, so no part ever
//     falls outside planFiling.
// The part that makes the order visible to a user is the last row.
//
// The blockers table sits in `## Parts` after the parts table, with at least
// one non-table line between the two (a header directly under the parts rows
// is a row error). Its header row is exactly BLOCKERS_HEADER, followed by a
// separator row; its rows run until the first non-`|` line. A
// header candidate (first two cells `Part` and `Other part`, in either order, any case,
// whitespace collapsed) that is not that exact header is a row error naming
// the line, never "table absent". One row for every pair of parts that depend
// on each other or touch the same files: `Part` is the later row's name and
// `Other part` the earlier row's (names are the parts table's, whatever their
// repository). `Kind` is one of KINDS:
//   - code: the later part changes or calls code the earlier part writes,
//     beyond a fixed shape or a small stated interface; always `Blocks: yes`.
//   - interface: the later part needs only a shape or a small interface; it
//     waits for the earliest part that fixes that shape and is built beside the
//     part it was first drawn behind.
//   - overlap: both edit the same files; `yes` unless the edits only add, in
//     which case `no`, and `Needs` says how the part built second merges.
// `Blocks` is `yes` or `no`; `Why` and `Needs` accept `—` for none. A `Why` or
// `Needs` holding `|` splits the row and is a row error. Agreement rules, each
// a row error: both names are parts of the table and `Part` is the later row;
// `Kind` and `Blocks` hold one of their values; no pair has two rows (either
// orientation); a code row is never `no`; a `yes` row has a non-empty `Why`; a
// `no` row has a non-empty `Needs`; every `Waits for` entry naming a part has
// exactly one `yes` row; every `yes` row has its `Waits for` entry; no `no` row
// has one. An entry naming `#N` or `owner/name#N` needs no row, and a `## Parts`
// section with no blockers table has no agreement errors. `Waits for` is the
// authority; `Blocks` is a checked second copy of it. A `no` row's `Needs` is
// approved text: it is in the digest and written into the body of each of the two parts, from its own rows.
//
// `## Approval` holds a `Status:` line and exactly one status line
//   `Approved: {YYYY-MM-DD} — digest sha256:{64 lowercase hex}`   (approvalLine)
// outside a fence; none, or more than one, is not approved.
// The digest is sha256 over three blocks joined with `\n`: `## Frame` and
// `## Approaches` (each its heading line, then its section lines without
// `Status:` lines, which flip from in-progress to done as steps finish after
// approval, so including them would invalidate every approval) and `## Parts`
// (its heading line, then each data row's first five cells, trimmed, joined
// with ` | `); every line is right-trimmed. Issue marks and the Estimate line
// are outside it, so filing never invalidates it. When a blockers header is found
// (even a malformed one, or one directly under the parts rows) the input gains a
// further `### Blockers` line, then each row's six cells as written (trimmed, never
// none-normalised), joined with ` | `, in table order; a design with no blockers
// header keeps today's digest, byte for byte (legacyPartsDigest is that algorithm).
//
// The worth-it measure is `## Frame`'s first `Measure:` line outside a fence, read verbatim; the
// parent issue carries it under a `## Worth-it measure` heading. `## Filing`
// (after `## Approval`) records the filing run.
//
// unitSlug: lowercase; every run of characters other than `a-z0-9` becomes one
// `-`; trimmed of `-`. designSlug: the design folder name without its leading
// `YYYY-MM-DD-`. A part's fingerprint is `{design-doc-slug}:{unit-slug}`.
'use strict';

const crypto = require('node:crypto');
const { fencedLineMask } = require('../markdown-blocks');
const { STATUS_RE, splitLines } = require('./notes');
const { sectionLines, sectionRange } = require('./design-md');
const { symbolicBlockerRef, REPO } = require('../issues/blocker-lines');

const PARTS_HEADING = 'Parts';
const APPROVAL_HEADING = 'Approval';
const FILING_HEADING = 'Filing';
const FRAME_HEADING = 'Frame';
const APPROACHES_HEADING = 'Approaches';
const WORTH_IT_HEADING = 'Worth-it measure';
const MEASURE_KEY = 'Measure';
const TABLE_HEADER = ['#', 'Part', 'Size', 'Repository', 'Waits for', 'Issue'];
const SIZES = ['size:low', 'size:medium', 'size:high'];
const ISSUE_COL = TABLE_HEADER.indexOf('Issue');
const BLOCKERS_HEADER = ['Part', 'Other part', 'Kind', 'Blocks', 'Why', 'Needs'];
const BLOCKERS_LABEL = '### Blockers';
const KINDS = ['code', 'interface', 'overlap'];
const BLOCKERS_HEADER_LINE = `| ${BLOCKERS_HEADER.join(' | ')} |`;
const ESTIMATE_BASIS = 'v6 records no per-size token use in its timing or model-profile data.';

// REPO (the owner/name pattern source) is imported from blocker-lines.js: one definition.
const REPO_RE = new RegExp(`^${REPO}$`);
// GitHub owner/name is case-insensitive: the one comparison of two repositories.
const sameRepository = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const FILED_RE = new RegExp(`^(${REPO})#\\d+$`);
const LEFT_RE = new RegExp(`^left for (${REPO})$`);
const EXTERNAL_RE = new RegExp(`^(?:${REPO})?#\\d+$`);
const NONE_VALUES = ['', '—', '–', '-'];
const SEPARATOR_RE = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
const APPROVED_RE = /^Approved: (\d{4}-\d{2}-\d{2}) — digest sha256:([0-9a-f]{64})$/;
// design-md.js sectionField's `{key}:` line rule, read here over unfenced lines only.
const MEASURE_RE = new RegExp(`^\\s*${MEASURE_KEY}:\\s*(.*?)\\s*$`, 'i');

function unitSlug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function designSlug(folderName) {
  return String(folderName).replace(/^\d{4}-\d{2}-\d{2}-/, '');
}

function cellsOf(line) {
  let s = line.trim().slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

// -> { lines, body: [full-text line index of each section line, with
// `fenced` marking those inside a fence] } for `## {heading}`, or null when
// the section is absent. The section's bounds are sectionLines'.
function sectionIndices(designText, heading) {
  const range = sectionRange(designText, heading);
  if (!range) return null;
  const lines = splitLines(designText);
  const fenced = fencedLineMask(lines);
  const { start, body } = range;
  const indices = [];
  for (let i = start + 1; i <= start + body.length; i++) indices.push(i);
  return { lines, indices, fenced };
}

// The section's lines outside a fence; null when the section is absent.
function unfencedSectionLines(designText, heading) {
  const s = sectionIndices(designText, heading);
  return s && s.indices.filter((i) => !s.fenced[i]).map((i) => s.lines[i]);
}

// -> { lines, present, header: index|null, rows: [line index] } for the
// `## Parts` table in the full text.
function locateTable(designText) {
  const s = sectionIndices(designText, PARTS_HEADING);
  if (!s) return { lines: splitLines(designText), present: false, header: null, rows: [] };
  const { lines, indices, fenced } = s;
  const isRow = (i) => !fenced[i] && lines[i].trim().startsWith('|');
  let header = null;
  const rows = [];
  for (const i of indices) {
    if (header === null) {
      if (isRow(i)) header = i;
    } else if (isRow(i)) {
      if (isBlockersHeader(lines[i])) break;
      rows.push(i);
    } else break;
  }
  return { lines, present: true, header, rows };
}

// A header candidate: first two cells are `Part` and `Other part` in either order,
// compared case-insensitively with whitespace collapsed. Whether it is exactly
// BLOCKERS_HEADER is locateBlockers' `exact`.
const isBlockersHeader = (line) => {
  if (!line.trim().startsWith('|')) return false;
  const [a, b] = cellsOf(line).map((x) => x.toLowerCase().replace(/\s+/g, ' '));
  const [p, o] = BLOCKERS_HEADER.map((x) => x.toLowerCase());
  return (a === p && b === o) || (a === o && b === p);
};

// Line indices of every blockers-header-shaped line in `## Parts` outside a fence.
function blockersHeaderLines(designText) {
  const s = sectionIndices(designText, PARTS_HEADING);
  if (!s) return [];
  return s.indices.filter((i) => !s.fenced[i] && isBlockersHeader(s.lines[i]));
}

// -> { present, header: index|null, inPartsRun, exact, rows: [line index] } for
// the blockers table in the full text: the first header-shaped line in `## Parts`
// outside a fence. `rows` are the `|` lines after its separator row, up to the
// first non-`|` line; empty when inPartsRun, not exact, or no separator follows.
function locateBlockers(designText) {
  const none = { present: false, header: null, inPartsRun: false, exact: false, rows: [] };
  const s = sectionIndices(designText, PARTS_HEADING);
  if (!s) return none;
  const { lines, indices, fenced } = s;
  const isRow = (i) => !fenced[i] && lines[i].trim().startsWith('|');
  const header = indices.find((i) => isRow(i) && isBlockersHeader(lines[i]));
  if (header === undefined) return none;
  const exact = cellsOf(lines[header]).join('\u0000') === BLOCKERS_HEADER.join('\u0000');
  // The parts table's own run: consecutive `|` lines from its first one.
  const inSection = new Set(indices);
  const first = indices.find(isRow);
  let end = first;
  while (inSection.has(end + 1) && isRow(end + 1)) end++;
  const inPartsRun = first !== undefined && header >= first && header <= end;
  const rows = [];
  if (exact && !inPartsRun && header + 1 < lines.length && isRow(header + 1)
    && SEPARATOR_RE.test(lines[header + 1].trim())) {
    for (let i = header + 2; inSection.has(i) && isRow(i); i++) rows.push(i);
  }
  return { present: true, header, inPartsRun, exact, rows };
}

// -> { present, rows: Row[], errors: string[] }; Row = { part, other, kind, blocks,
// why, needs }. `parts` is parseParts' parts list. Agreement errors need the table.
function parseBlockers(designText, parts) {
  const loc = locateBlockers(designText);
  if (!loc.present) return { present: false, rows: [], errors: [] };
  if (loc.inPartsRun) return { present: true, rows: [], errors: [] };
  const lines = splitLines(designText);
  const errors = [];
  if (!loc.exact) {
    errors.push(`blockers header '${lines[loc.header].trim()}' is not '${BLOCKERS_HEADER_LINE}'`);
    return { present: true, rows: [], errors };
  }
  if (blockersHeaderLines(designText).length > 1) errors.push('a second blockers table');
  const next = lines[loc.header + 1];
  if (next === undefined || !SEPARATOR_RE.test(next.trim())) {
    errors.push('blockers header: not followed by a separator row');
    return { present: true, rows: [], errors };
  }
  const byName = new Map(parts.map((p) => [p.name, p]));
  const rows = [];
  const numbers = new Map();
  const pairs = new Set();
  loc.rows.forEach((lineIdx, k) => {
    const at = `blockers row ${k + 1}`;
    const cells = cellsOf(lines[lineIdx]);
    if (cells.length !== BLOCKERS_HEADER.length) {
      errors.push(`${at}: expected ${BLOCKERS_HEADER.length} cells, found ${cells.length} — a '|' inside Why or Needs splits the row`);
      return;
    }
    const [part, other, kind, blocks, why, needs] = cells;
    const row = { part, other, kind, blocks, why: noneValue(why) ? '' : why, needs: noneValue(needs) ? '' : needs };
    rows.push(row);
    numbers.set(row, k + 1);
    const a = byName.get(part);
    const b = byName.get(other);
    if (!a) errors.push(`${at}: Part names unknown part '${part}'`);
    if (!b) errors.push(`${at}: Other part names unknown part '${other}'`);
    if (a && b) {
      if (a.n === b.n) errors.push(`${at}: Part and Other part name the same part '${part}'`);
      else {
        if (a.n < b.n) errors.push(`${at}: '${part}' is the earlier row; Part must be the later row`);
        const [later, earlier] = a.n > b.n ? [part, other] : [other, part];
        const pair = `${later}\u0000${earlier}`;
        if (pairs.has(pair)) errors.push(`${at}: a second row for the pair '${later}' and '${earlier}'`);
        pairs.add(pair);
      }
    }
    if (!KINDS.includes(kind)) errors.push(`${at}: Kind '${kind}' is not one of ${KINDS.join(', ')}`);
    if (blocks !== 'yes' && blocks !== 'no') errors.push(`${at}: Blocks '${blocks}' is not yes or no`);
    if (kind === 'code' && blocks === 'no') errors.push(`${at}: a code row is always Blocks: yes`);
    if (blocks === 'no' && !row.needs) errors.push(`${at}: Blocks: no needs a non-empty Needs`);
    if (blocks === 'yes' && !row.why) errors.push(`${at}: Blocks: yes needs a non-empty Why`);
  });
  // Agreement with Waits for, over rows whose two names are parts in the right order.
  const ordered = (r) => {
    const a = byName.get(r.part);
    const b = byName.get(r.other);
    return a && b && a.n > b.n;
  };
  const rowAt = (r) => `blockers row ${numbers.get(r)}`;
  for (const p of parts) {
    for (const w of p.waitsFor) {
      if (EXTERNAL_RE.test(w) || !byName.has(w)) continue;
      const yes = rows.filter((r) => r.part === p.name && r.other === w && r.blocks === 'yes');
      if (yes.length === 0) errors.push(`row ${p.n}: Waits for entry '${w}' has no blockers row with Blocks: yes`);
      else if (yes.length > 1) errors.push(`row ${p.n}: Waits for entry '${w}' has ${yes.length} blockers rows with Blocks: yes`);
    }
  }
  for (const r of rows) {
    if (!ordered(r)) continue;
    const waits = byName.get(r.part).waitsFor.includes(r.other);
    if (r.blocks === 'yes' && !waits) errors.push(`${rowAt(r)}: Blocks: yes but '${r.part}' does not wait for '${r.other}'`);
    if (r.blocks === 'no' && waits) errors.push(`${rowAt(r)}: Blocks: no but '${r.part}' waits for '${r.other}'`);
  }
  return { present: true, rows, errors };
}

// Why an Issue cell is malformed for a row of `repository`, or null when it is fine.
function issueProblem(issue, repository) {
  if (noneValue(issue)) return null;
  const repo = markRepository(issue);
  if (repo === null) return `Issue '${issue}' is not empty, 'owner/name#N' or 'left for owner/name'`;
  if (!sameRepository(repo, repository)) return `Issue '${issue}' names another repository than the part's own '${repository}'`;
  return null;
}

// The `owner/name` an `owner/name#N` or `left for owner/name` mark names; null for anything else.
function markRepository(mark) {
  const m = FILED_RE.exec(mark) || LEFT_RE.exec(mark);
  return m ? m[1] : null;
}

// The `owner/name` a `left for owner/name` mark names; null for anything else.
function leftForRepository(mark) {
  const m = LEFT_RE.exec(mark);
  return m ? m[1] : null;
}

function noneValue(cell) {
  return NONE_VALUES.includes(cell);
}

const NO_BLOCKERS = () => ({ present: false, rows: [], errors: [] });

// -> { present, parts: Part[], errors: string[], blockers: { present, rows, errors } };
// errors holds the part-row errors, then blockers.errors.
function parseParts(designText) {
  const { lines, present, header, rows } = locateTable(designText);
  if (!present) return { present, parts: [], errors: [], blockers: NO_BLOCKERS() };
  if (header === null) return { present, parts: [], errors: ['no parts table in ## Parts'], blockers: NO_BLOCKERS() };
  const headerCells = cellsOf(lines[header]);
  if (headerCells.join('\u0000') !== TABLE_HEADER.join('\u0000')) {
    return { present, parts: [], errors: [`header row: expected '| ${TABLE_HEADER.join(' | ')} |'`], blockers: NO_BLOCKERS() };
  }
  if (!rows.length || !SEPARATOR_RE.test(lines[rows[0]].trim())) {
    return { present, parts: [], errors: ['header row: not followed by a separator row'], blockers: NO_BLOCKERS() };
  }
  const dataRows = rows.slice(1);
  if (!dataRows.length) return { present, parts: [], errors: ['no part rows in the parts table'], blockers: NO_BLOCKERS() };

  const names = dataRows.map((i) => cellsOf(lines[i])[1] || '');
  const slugs = new Map();
  const parts = [];
  const errors = [];
  dataRows.forEach((lineIdx, k) => {
    const n = k + 1;
    const cells = cellsOf(lines[lineIdx]);
    if (cells.length !== TABLE_HEADER.length) {
      errors.push(`row ${n}: expected ${TABLE_HEADER.length} cells, found ${cells.length}`);
      return;
    }
    const [num, name, size, repository, waits, issue] = cells;
    const why = [];
    if (num !== String(n)) why.push(`'#' is '${num}', expected ${n}`);
    const slug = unitSlug(name);
    if (!name) why.push('empty Part cell');
    else if (!slug) why.push(`Part '${name}' has no slug`);
    else if (slug === 'parent') why.push(`Part '${name}' slugs to the reserved 'parent'`);
    else if (slugs.has(slug)) why.push(`Part '${name}' has the same slug '${slug}' as row ${slugs.get(slug)}`);
    else slugs.set(slug, n);
    if (!SIZES.includes(size)) why.push(`Size '${size}' is not one of ${SIZES.join(', ')}`);
    if (!REPO_RE.test(repository)) why.push(`Repository '${repository}' is not owner/name`);
    const waitsFor = noneValue(waits) ? [] : waits.split(',').map((w) => w.trim());
    for (const w of waitsFor) {
      if (EXTERNAL_RE.test(w)) continue;
      const at = names.indexOf(w);
      if (!w) why.push('empty Waits for entry');
      else if (at === k) why.push(`waits for itself ('${w}')`);
      else if (at > k) why.push(`waits for '${w}', a later row`);
      else if (at === -1) why.push(`waits for unknown part '${w}'`);
    }
    const issueWhy = issueProblem(issue, repository);
    if (issueWhy) why.push(issueWhy);
    if (why.length) errors.push(`row ${n}: ${why.join('; ')}`);
    parts.push({ n, name, slug, size, repository, waitsFor, issue: noneValue(issue) ? null : issue });
  });
  if (locateBlockers(designText).inPartsRun) {
    errors.push(`row ${dataRows.length + 1}: the blockers table header sits directly under the parts table — keep a non-table line between them`);
  }
  const blockers = parseBlockers(designText, parts);
  return { present, parts, errors: [...errors, ...blockers.errors], blockers };
}

function block(heading, bodyLines) {
  return [`## ${heading}`, ...bodyLines].map((l) => l.replace(/\s+$/, ''));
}

// 64-char lowercase hex sha256 of the approval's input; null when Frame,
// Approaches or Parts is missing. The input lines are the legacy ones, then
// BLOCKERS_LABEL and each blockers row's six raw cells when a blockers header is found.
function digestOf(designText, withBlockers) {
  const frame = sectionLines(designText, FRAME_HEADING);
  const approaches = sectionLines(designText, APPROACHES_HEADING);
  const { lines, present, rows } = locateTable(designText);
  if (!frame || !approaches || !present) return null;
  const notStatus = (l) => !STATUS_RE.test(l);
  const rowText = rows.slice(1).map((i) => cellsOf(lines[i]).slice(0, ISSUE_COL).join(' | '));
  const input = [
    ...block(FRAME_HEADING, frame.filter(notStatus)),
    ...block(APPROACHES_HEADING, approaches.filter(notStatus)),
    ...block(PARTS_HEADING, rowText),
  ];
  const blockers = withBlockers ? locateBlockers(designText) : { present: false, rows: [] };
  if (blockers.present) {
    input.push(BLOCKERS_LABEL, ...blockers.rows.map((i) => cellsOf(lines[i]).join(' | ')));
  }
  return crypto.createHash('sha256').update(input.join('\n'), 'utf8').digest('hex');
}

// The pre-change algorithm (the blockers table is not an input) over this release's
// table locator. For a design with the blockers header directly under the parts
// rows, locateTable now stops at that header, where the previous release read those
// lines as part rows, so the two digests differ for that shape.
const legacyPartsDigest = (designText) => digestOf(designText, false);
const partsDigest = (designText) => digestOf(designText, true);

function approvalLine(date, digest) {
  return `Approved: ${date} — digest sha256:${digest}`;
}

function measure(designText) {
  for (const line of unfencedSectionLines(designText, FRAME_HEADING) || []) {
    const m = MEASURE_RE.exec(line);
    if (m) return m[1];
  }
  return null;
}

// reason precedence: no-parts -> invalid-parts -> not-approved -> digest-mismatch -> approved.
function checkApproval(designText) {
  const { present, parts, errors: parseErrors, blockers } = parseParts(designText);
  const digest = partsDigest(designText);
  const out = (reason, errors) => ({
    approved: reason === 'approved', reason, parts, errors, measure: measure(designText), digest, blockers,
  });
  if (!present) return out('no-parts', []);
  const errors = [...parseErrors];
  for (const h of [FRAME_HEADING, APPROACHES_HEADING]) {
    if (!sectionLines(designText, h)) errors.push(`missing ## ${h} section`);
  }
  if (errors.length) return out('invalid-parts', errors);
  const approvals = (unfencedSectionLines(designText, APPROVAL_HEADING) || [])
    .map((l) => APPROVED_RE.exec(l.trim())).filter(Boolean);
  if (approvals.length !== 1) return out('not-approved', errors);
  return out(approvals[0][2] === digest ? 'approved' : 'digest-mismatch', errors);
}

function estimate(parts) {
  const bySize = Object.fromEntries(SIZES.map((s) => [s, parts.filter((p) => p.size === s).length]));
  const count = parts.length;
  const sizes = SIZES.map((s) => `${bySize[s]} ${s}`).join(', ');
  const line = `Estimate: ${count} ${count === 1 ? 'part' : 'parts'} — ${sizes}. Tokens: not estimated — ${ESTIMATE_BASIS}`;
  return { count, bySize, tokens: null, basis: ESTIMATE_BASIS, line };
}

// Rewrites only the Issue cell of each named row: an empty cell, a `left for …`
// cell, or one already holding the same mark. A cell holding anything else, or
// a mark naming another repository than the row's, is a conflict and stays as
// it is, as is a row whose cell count differs from the table's columns.
function markFiled(designText, marks) {
  const { lines, rows } = locateTable(designText);
  const eol = String(designText).includes('\r\n') ? '\r\n' : '\n';
  const byName = new Map(rows.slice(1).map((i) => [cellsOf(lines[i])[1], i]));
  const unknown = [];
  const conflicts = [];
  const marked = [];
  for (const [name, mark] of Object.entries(marks)) {
    const markRepo = markRepository(mark);
    if (markRepo === null) {
      throw new TypeError(`markFiled: '${mark}' for '${name}' is not an 'owner/name#N' or 'left for owner/name' mark`);
    }
    const i = byName.get(name);
    if (i === undefined) {
      unknown.push(name);
      continue;
    }
    if (cellsOf(lines[i]).length !== TABLE_HEADER.length) {
      conflicts.push(name);
      continue;
    }
    const segs = lines[i].split('|');
    const current = (segs[ISSUE_COL + 1] || '').trim();
    if (!sameRepository(markRepo, cellsOf(lines[i])[3])) {
      conflicts.push(name);
      continue;
    }
    if (sameRepository(current, mark)) continue;
    if (!noneValue(current) && !LEFT_RE.test(current)) {
      conflicts.push(name);
      continue;
    }
    segs[ISSUE_COL + 1] = ` ${mark} `;
    lines[i] = segs.join('|');
    marked.push(name);
  }
  return { text: lines.join(eol), marked, unknown, conflicts };
}

// A blocker on a part left for another repository: its name and that part's
// Repository cell, spelled as the table spells it. The earlier run writes it as
// `Blocked by: {ref}`; the later run's writeBack `line` is that same text.
const symbolicRef = (name, repository) => symbolicBlockerRef({ part: name, repository });

// What one filing run from `thisRepository` does with the parts table. Takes
// parts from a parse with no errors; a Waits for name matching no part, or a
// this-repository part that is neither fileable nor filed, throws.
// `rows` (the blockers table's rows, none by default) is additive: each `file`
// entry gains the `Blocks: yes` rows it is the later part of, then the `Blocks: no`
// rows it is on either side of, each naming the other part and its Repository
// cell. `blockers` is still built from Waits for alone.
function planFiling(parts, thisRepository, rows = []) {
  const filed = (p) => p.issue !== null && FILED_RE.test(p.issue) && sameRepository(markRepository(p.issue), p.repository);
  const file = parts.filter((p) => sameRepository(p.repository, thisRepository)
    && (p.issue === null || (LEFT_RE.test(p.issue) && sameRepository(markRepository(p.issue), thisRepository))));
  for (const p of parts) {
    if (sameRepository(p.repository, thisRepository) && !file.includes(p) && !filed(p)) {
      throw new Error(`planFiling: part '${p.name}' of ${thisRepository} is neither fileable nor filed (Issue '${p.issue}')`);
    }
  }
  const fileNames = new Set(file.map((p) => p.name));
  const byName = new Map(parts.map((p) => [p.name, p]));
  const blocker = (w) => {
    if (EXTERNAL_RE.test(w)) return { kind: 'issue', ref: w };
    if (fileNames.has(w)) return { kind: 'sibling', ref: w };
    const p = byName.get(w);
    if (!p) throw new Error(`planFiling: Waits for names unknown part '${w}'`);
    if (filed(p)) return { kind: 'issue', ref: p.issue };
    return { kind: 'symbolic', ref: symbolicRef(w, p.repository) };
  };
  const writeBack = [];
  for (const p of parts) {
    if (sameRepository(p.repository, thisRepository) || !filed(p)) continue;
    for (const w of p.waitsFor) {
      if (fileNames.has(w)) writeBack.push({ issue: p.issue, waitsOn: w, line: `Blocked by: ${symbolicRef(w, byName.get(w).repository)}` });
    }
  }
  const rowsOf = (p) => {
    const carried = [
      ...rows.filter((r) => r.blocks === 'yes' && r.part === p.name),
      ...rows.filter((r) => r.blocks === 'no' && (r.part === p.name || r.other === p.name)),
    ];
    return carried.map((r) => {
      const otherPart = r.part === p.name ? r.other : r.part;
      const other = byName.get(otherPart);
      return { ...r, otherPart, otherRepository: other ? other.repository : null };
    });
  };
  return {
    file: file.map((p) => ({ ...p, blockers: p.waitsFor.map(blocker), rows: rowsOf(p) })),
    skipped: parts.filter(filed).map((p) => p.name),
    leftFor: parts.filter((p) => !sameRepository(p.repository, thisRepository) && !filed(p))
      .map((p) => ({ name: p.name, repository: p.repository })),
    writeBack,
  };
}

// Order functions. Pure; they read part names only. An entry naming `#N` or
// `owner/name#N`, an unknown name, or a part that is not an earlier row is
// ignored, so a malformed table never throws here.
function directWaits(parts) {
  const index = new Map(parts.map((p, i) => [p.name, i]));
  return parts.map((p, i) => [...new Set((p.waitsFor || []).map((w) => index.get(w))
    .filter((j) => j !== undefined && j < i))]);
}

// Every part each part waits for, directly or not, as names in table order.
function waitsForInAll(parts) {
  const direct = directWaits(parts);
  const all = [];
  const out = {};
  parts.forEach((p, i) => {
    const set = new Set();
    for (const j of direct[i]) { set.add(j); for (const k of all[j]) set.add(k); }
    all.push(set);
    out[p.name] = [...set].sort((a, b) => a - b).map((j) => parts[j].name);
  });
  return out;
}

// Wave 1 holds the parts waiting for no part; a part's wave is 1 + its blockers' highest.
function waves(parts) {
  const direct = directWaits(parts);
  const wave = [];
  const out = [];
  parts.forEach((p, i) => {
    wave[i] = 1 + Math.max(0, ...direct[i].map((j) => wave[j]));
    (out[wave[i] - 1] = out[wave[i] - 1] || []).push(p.name);
  });
  return out;
}

// Length of the longest run starting at each part and going on to its dependents.
function chainLengths(parts, direct) {
  const dependents = parts.map(() => []);
  direct.forEach((ds, i) => { for (const j of ds) dependents[j].push(i); });
  const len = [];
  for (let i = parts.length - 1; i >= 0; i--) len[i] = 1 + Math.max(0, ...dependents[i].map((d) => len[d]));
  return { len, dependents };
}

// The longest chain, blocker first. Ties: the earliest start, then at each step
// the earliest next part in table order.
function longestChain(parts) {
  const { len, dependents } = chainLengths(parts, directWaits(parts));
  const bySize = { 'size:low': 0, 'size:medium': 0, 'size:high': 0 };
  const length = parts.length ? Math.max(...len) : 0;
  const chain = [];
  let cur = length ? len.indexOf(length) : -1;
  while (cur !== -1) {
    chain.push(cur);
    cur = dependents[cur].find((d) => len[d] === len[cur] - 1) ?? -1;
  }
  for (const i of chain) if (parts[i].size in bySize) bySize[parts[i].size]++;
  return { parts: chain.map((i) => parts[i].name), length, bySize };
}

// Every longest chain holding a consecutive pair `other → part` whose row is
// `Blocks: yes` with a Kind other than `code`, each whole, in table order.
function loosenable(parts, rows) {
  const { len, dependents } = chainLengths(parts, directWaits(parts));
  const max = parts.length ? Math.max(...len) : 0;
  const loose = new Set(rows.filter((r) => r.blocks === 'yes' && r.kind !== 'code').map((r) => `${r.other}\u0000${r.part}`));
  const found = [];
  const walk = (chain) => {
    const cur = chain[chain.length - 1];
    if (len[cur] === 1) {
      const names = chain.map((i) => parts[i].name);
      if (names.some((n, k) => k > 0 && loose.has(`${names[k - 1]}\u0000${n}`))) found.push(names);
      return;
    }
    for (const d of dependents[cur]) if (len[d] === len[cur] - 1) walk([...chain, d]);
  };
  parts.forEach((p, i) => { if (len[i] === max && max) walk([i]); });
  return found;
}

const sideBySide = (rows) => rows.filter((r) => r.blocks === 'no');

function orderLines(chain, waveList) {
  const n = chain.length;
  const b = chain.bySize;
  const head = n === 0
    ? 'Longest chain: 0 parts.'
    : `Longest chain: ${n} ${n === 1 ? 'part' : 'parts'} — ${b['size:low']} size:low, ${b['size:medium']} size:medium, ${b['size:high']} size:high: ${chain.parts.join(' → ')}`;
  const w = waveList.length;
  return {
    chain: head,
    waves: w === 0 ? 'Waves: none.' : `Waves: ${w} ${w === 1 ? 'wave' : 'waves'} of ${waveList.map((x) => x.length).join(', ')} parts`,
  };
}

module.exports = {
  waitsForInAll, waves, longestChain, loosenable, sideBySide, orderLines,
  PARTS_HEADING, APPROVAL_HEADING, FILING_HEADING, FRAME_HEADING, APPROACHES_HEADING, WORTH_IT_HEADING,
  MEASURE_KEY, TABLE_HEADER, BLOCKERS_HEADER, KINDS, SIZES, REPO_RE, locateBlockers, parseBlockers, sameRepository,
  markRepository, leftForRepository, parseParts, partsDigest, legacyPartsDigest, approvalLine, checkApproval, estimate, measure, unitSlug, designSlug, markFiled,
  planFiling,
};
