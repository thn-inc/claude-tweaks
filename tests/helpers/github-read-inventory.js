'use strict';
// tests/helpers/github-read-inventory.js — #6728: the checker behind tests/skill-text-github-reads.test.js.
// It finds every typed gh issue view / gh pr view / gh pr checks occurrence under the swept roots,
// maps each to its row in docs/reference/github-read-text-inventory.md (keyed by file, trimmed line
// text and occurrence number), and reports every way the skill text and the inventory disagree, plus
// the gh-read.js call shape every skill line must keep (served fields only, no -q/--jq). Each
// violation is one string starting "{file}:{line}: " (a stale row: "{file}: ").
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('./read-skill');

const INVENTORY_PATH = 'docs/reference/github-read-text-inventory.md';
const ROOTS = ['plugin/skills', 'plugin/agents', 'plugin/workflows'];
const CLOSED_REASONS = ['merge step', 'unserved', 'no gh', 'names, does not run', 'watch'];
const MERGE_PATH_FILES = [
  'plugin/skills/_shared/pr-first-merge.md',
  'plugin/skills/_shared/pr-first-merge-appendix.md',
  'plugin/skills/dispatch/close-out.md',
  'plugin/skills/dispatch/close-out-update.md',
  'plugin/skills/dispatch/settle-and-merge.md',
];
const MCP_ROUTE_FILES = ['plugin/skills/_shared/github-write-transport.md', 'plugin/skills/dispatch/mcp-transport.md'];
const READ_STATES = ['green', 'red', 'pending', 'read-failed'];

// The one occurrence pattern: gh, an optional -R/--repo and its value, then one of the three commands.
const OCCURRENCE_RE = /\bgh(?:\s+(?:-R|--repo)\s+\S+)?\s+(issue view|pr view|pr checks)\b/;
// A line wrapped mid-command with no \: it ends in gh, gh issue, gh pr, or gh with -R/--repo and its value,
// ignoring a trailing backtick or space. Prose can end the same way, so a wrapped line is joined only when
// the join completes an occurrence neither line holds alone.
const WRAPPED_RE = /\bgh(?:\s+(?:-R|--repo)\s+[^\s`]+)?(?:\s+(?:issue|pr))?[\s`]*$/;
// A gh-read.js call: the shell form (`gh-read.js" issue`) or the argv form a node program spawns
// (`'…/gh-read.js', 'issue'`, the second capture set).
const GH_READ_CALL_RE = /gh-read\.js(?:"?\s+|(['"]),\s*['"])(issue|pr)\b/g;
// An exit-4 branch: the shell house shape's `[ "$RC" -eq 4 ]`, or a spawning program's `status === 4`.
const EXIT4_GUARD_RE = /-eq\s+4\b|\bstatus\s*===?\s*4\b/;
const PR_CHECKS_CALL_RE = /pr-checks\.js/g;
// Where one gh-read.js call's flags end: a code span's close, a shell separator, or the next command.
const CALL_END_RE = /`|;|&&|\|\||\s\|\s|\)|\bgh\s|gh-read\.js/;
const JQ_FLAG_RE = /(?:^|\s)(?:-q|--jq)(?=\s|=|$)/;

const splitLines = (text) => text.split(/\r?\n/);

// Logical lines: a line ending in "\", or wrapped mid-command (WRAPPED_RE) where the join completes an
// occurrence, is joined with the lines it continues onto, keyed by its first line. A wrapped line's
// continuation that starts a command of its own completes the wrapped command's text but is not absorbed:
// it is also its own logical line. A WRAPPED_RE line whose join completes nothing is not joined at all.
function logicalLines(text) {
  const lines = splitLines(text);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const first = i;
    let joined = lines[i];
    while (i + 1 < lines.length) {
      if (/\\\s*$/.test(lines[i])) joined = joined.replace(/\\\s*$/, ' ') + lines[++i];
      else if (WRAPPED_RE.test(lines[i])) {
        const own = lines[i + 1].search(OCCURRENCE_RE);
        // A continuation holding its own command lends the wrapped command only its text before that command.
        const lent = (own === -1 ? lines[i + 1] : lines[i + 1].slice(0, own)).trimStart();
        const candidate = joined.replace(/[\s`]*$/, ' ') + lent;
        if (OCCURRENCE_RE.test(joined) || !OCCURRENCE_RE.test(candidate)) break;
        joined = candidate;
        if (own !== -1) break;
        i++;
      } else break;
    }
    out.push({ line: first + 1, first: lines[first], joined });
  }
  return out;
}

function findOccurrences(text) {
  return logicalLines(text)
    .filter((l) => OCCURRENCE_RE.test(l.joined))
    .map((l) => ({ line: l.line, text: l.first.trim() }));
}

function resolveRow(text, rowText, occurrence) {
  const lines = splitLines(text);
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === rowText && ++seen === occurrence) return i + 1;
  }
  return null;
}

const INVENTORY_HEADER = ['File', 'Line', 'Occurrence', 'Outcome'];
const cellsOf = (line) => line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

// The rows of the one table headed "| File | Line | Occurrence | Outcome |", up to the first non-table
// line after it; any other table in the document is never read. Cells split on a | not preceded by a
// backslash, and \| unescaped. A row that does not have the four cells, an integer occurrence and a
// known outcome comes back with malformed set.
function parseInventory(md) {
  const rows = [];
  let inTable = false;
  for (const raw of splitLines(md)) {
    const line = raw.trim();
    if (!inTable) {
      inTable = line.startsWith('|') && cellsOf(line).join('|') === INVENTORY_HEADER.join('|');
      continue;
    }
    if (!line.startsWith('|')) break;
    const cells = cellsOf(line);
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const entry = { row: rows.length + 1, file: cells[0], text: cells[1], occurrence: Number(cells[2]), outcome: null, reason: null };
    const outcome = cells[3] || '';
    if (outcome === 'swapped' || outcome === 'swapped, fresh') entry.outcome = outcome;
    else if (outcome.startsWith('kept:')) { entry.outcome = 'kept'; entry.reason = outcome.slice('kept:'.length).trim(); }
    if (cells.length !== 4 || !Number.isInteger(entry.occurrence) || entry.occurrence < 1 || entry.outcome === null) entry.malformed = true;
    rows.push(entry);
  }
  return rows;
}

// Throws when a declared root is missing (a vanished root would silently shrink the sweep) or any
// directory under it cannot be read; violations() reports the throw as a violation.
function loadCorpus(root) {
  const corpus = new Map();
  const walk = (rel) => {
    const abs = path.resolve(root, rel);
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch (e) {
      throw new Error(rel + (e.code === 'ENOENT' ? ': swept root is missing' : ': cannot be read (' + e.code + ')'));
    }
    for (const entry of entries) {
      const child = rel + '/' + entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) corpus.set(child, readText(path.resolve(root, child)));
    }
  };
  for (const r of ROOTS) walk(r);
  return corpus;
}

// The flags of one gh-read.js call: from the call to the first CALL_END_RE match after it.
function callSegment(text, start) {
  const rest = text.slice(start);
  const end = rest.search(CALL_END_RE);
  return end === -1 ? rest : rest.slice(0, end);
}

function requestedFields(segment) {
  const fields = [];
  const re = /--(?:json|raw)\s+(\S+)/g;
  let m;
  while ((m = re.exec(segment)) !== null) {
    for (const token of m[1].replace(/^["']|["']$/g, '').split(',')) {
      if (token && !token.includes('{')) fields.push(token);
    }
  }
  return fields;
}

// What would hide one gh-read.js call's exit status, or null. A spawning program (the argv form) always
// needs its own exit-4 branch, since node does not pass a child's status on. A shell call is hidden by a
// 2>/dev/null among its flags, or by a || or a pipe straight after it (past a closing $( ) or quote); a
// pipe after a later separator — "X=$(…) || {…}; printf … "$X" | grep" — reads a variable, not the call.
function hiddenBy(text, segStart, segment, argv) {
  if (argv) return 'a spawning program';
  if (/2>\s*\/dev\/null/.test(segment)) return '2>/dev/null';
  if (/\|/.test(segment)) return 'a pipe';
  const after = text.slice(segStart + segment.length).replace(/^[\s)"']*/, '');
  if (after.startsWith('||')) return '||';
  if (after.startsWith('|')) return 'a pipe';
  return null;
}

// Each gh-read.js call on a logical line: unserved fields, -q/--jq, and a hidden exit with no exit-4 branch.
function ghReadCallViolations(file, lline, served) {
  const out = [];
  for (const m of lline.joined.matchAll(GH_READ_CALL_RE)) {
    const argv = m[1] !== undefined;
    const kind = m[2];
    const start = m.index + m[0].length;
    const raw = callSegment(lline.joined, start);
    // The argv form's elements read as shell words: ", '--json', 'body']" -> "  --json  body".
    const segment = argv ? raw.replace(/['"[\]]/g, '').replace(/,/g, ' ') : raw;
    for (const field of requestedFields(segment)) {
      if (!served[kind].includes(field)) out.push(file + ':' + lline.line + ': gh-read.js ' + kind + ' asks for unserved field ' + field);
    }
    if (JQ_FLAG_RE.test(segment)) out.push(file + ':' + lline.line + ': gh-read.js line carries -q/--jq');
    const hidden = hiddenBy(lline.joined, start, raw, argv);
    if (hidden && !EXIT4_GUARD_RE.test(lline.joined)) {
      out.push(file + ':' + lline.line + ': gh-read.js ' + kind + ' exit hidden behind ' + hidden + ' with no exit-4 branch');
    }
  }
  return out;
}

// The states missing from the clause holding each pr-checks.js call: from the call to the first
// "; ", a ". " that opens a new sentence (an uppercase letter, a backtick or the end of the line
// follows it — so "e.g. " does not cut it), or the end of the line.
function missingReadStates(lineText) {
  const missing = new Set();
  for (const m of lineText.matchAll(PR_CHECKS_CALL_RE)) {
    const rest = lineText.slice(m.index + m[0].length);
    const end = rest.search(/; |\. (?=[A-Z`]|$)/);
    const clause = end === -1 ? rest : rest.slice(0, end);
    for (const s of READ_STATES) if (!clause.includes('`' + s + '`')) missing.add(s);
  }
  return READ_STATES.filter((s) => missing.has(s));
}

function violations(opts = {}) {
  const root = opts.root || path.resolve(__dirname, '..', '..');
  let files = opts.files;
  if (files === undefined) {
    try { files = loadCorpus(root); } catch (e) { return [e.message]; }
  }
  let inventory = opts.inventory;
  if (inventory === undefined) {
    try {
      inventory = readText(path.resolve(root, INVENTORY_PATH));
    } catch (e) {
      return [INVENTORY_PATH + (e.code === 'ENOENT' ? ': inventory is missing' : ': inventory cannot be read (' + (e.code || e.message) + ')')];
    }
  }
  const served = opts.served || require(path.resolve(root, 'plugin/bin/gh-read.js')).SERVED_FIELDS;
  const out = [];

  // Rows: resolve each to its line, then check its outcome against that line.
  const rowAt = new Map();
  for (const r of parseInventory(inventory)) {
    if (r.malformed) { out.push(INVENTORY_PATH + ': inventory row ' + r.row + ' is malformed'); continue; }
    const text = files.get(r.file);
    const line = text === undefined ? null : resolveRow(text, r.text, r.occurrence);
    const isOccurrence = line !== null && findOccurrences(text).some((o) => o.line === line);
    // A kept row exists for an occurrence; a kept row on a line that types no command is stale.
    if (line === null || (r.outcome === 'kept' && !isOccurrence)) {
      out.push(r.file + ': inventory row ' + r.row + ' names an occurrence that no longer exists');
      continue;
    }
    rowAt.set(r.file + ':' + line, r);
    const at = r.file + ':' + line + ': ';
    // A swapped line's checks read the whole command, joined across its \ continuations.
    const lineText = (logicalLines(text).find((l) => l.line === line) || { joined: splitLines(text)[line - 1] }).joined;
    const inMergePath = MERGE_PATH_FILES.includes(r.file);
    const mergeStep = r.outcome === 'kept' && r.reason === 'merge step';
    if (r.outcome === 'kept' && !CLOSED_REASONS.includes(r.reason)) { out.push(at + 'kept reason "' + r.reason + '" is not in the closed list — add a reason to `github-read-text-inventory.md`\'s closed list'); continue; }
    if (mergeStep && !inMergePath) { out.push(at + 'merge step is valid only in the five merge-path files'); continue; }
    if (inMergePath && !mergeStep) { out.push(at + 'an occurrence in a merge-path file must be kept: merge step'); continue; }
    if (r.outcome === 'kept' && r.reason === 'no gh' && !MCP_ROUTE_FILES.includes(r.file)) { out.push(at + 'no gh is valid only in the two MCP-route files'); continue; }
    if (r.outcome === 'kept') continue;
    if (isOccurrence) continue; // reported below as an occurrence whose row is not kept
    const namesGhRead = /gh-read\.js/.test(lineText);
    const namesPrChecks = /pr-checks\.js/.test(lineText);
    if (!namesGhRead && !namesPrChecks) { out.push(at + "swapped row's line names neither gh-read.js nor pr-checks.js"); continue; }
    if (r.outcome === 'swapped, fresh') {
      if (!namesGhRead) out.push(at + 'swapped, fresh applies to gh-read.js lines only');
      else if (!/(?:^|[\s'"])--fresh\b/.test(lineText)) out.push(at + 'swapped, fresh row lacks --fresh');
    } else if (namesPrChecks) {
      for (const s of missingReadStates(lineText)) out.push(at + 'rewritten pr checks step does not name ' + s);
    }
  }

  // Occurrences: each needs a row, and that row kept. Every line naming gh-read.js needs a row too, so a
  // swapped line edited away from its row fails at its own file and line. Every gh-read.js call: served
  // fields, no -q/--jq.
  for (const [file, text] of files) {
    const logical = logicalLines(text);
    for (const l of logical) {
      const command = l.joined.match(OCCURRENCE_RE);
      if (!command) continue;
      const name = '`gh ' + command[1] + '`';
      const r = rowAt.get(file + ':' + l.line);
      if (!r) out.push(file + ':' + l.line + ': types ' + name + ' with no inventory row');
      else if (r.outcome !== 'kept') out.push(file + ':' + l.line + ': types ' + name + ' but its row is not kept');
    }
    for (const l of logical) {
      if (/gh-read\.js/.test(l.joined) && !OCCURRENCE_RE.test(l.joined) && !rowAt.has(file + ':' + l.line)) {
        out.push(file + ':' + l.line + ': names gh-read.js with no inventory row');
      }
      out.push(...ghReadCallViolations(file, l, served));
    }
  }
  return out;
}

module.exports = {
  INVENTORY_PATH, ROOTS, CLOSED_REASONS, MERGE_PATH_FILES, MCP_ROUTE_FILES, READ_STATES,
  findOccurrences, resolveRow, parseInventory, loadCorpus, violations,
};
