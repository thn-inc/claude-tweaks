'use strict';
// The engine's limits table (#7016): plugin/engine/limits.json as data, and the `Needs:` line a builder writes
// to name a limit. The closed list of words is shapes.NEEDS_WORDS; `other` is the open entry and has no line.
// Each line's `knows` and `outcome` describe walk 3c for the maintainer; no code reads them. Only the sandbox line's `refusals` are
// read (refusalsOf, sandboxRefusal).
const fs = require('node:fs');
const path = require('node:path');
const { NEEDS_WORDS, NEED_SANDBOX, NEED_OTHER, parseNeeds, result } = require('./shapes');
const { createFailureCollector, MAX_NAME } = require('./failing-output');

const LIMITS_PATH = path.join(__dirname, '..', '..', '..', 'engine', 'limits.json');
const REFUSAL_KEYS = ['name', 'pattern', 'note'];

const filled = (v) => typeof v === 'string' && v.trim() !== '';

function validateLimits(obj) {
  const errors = [];
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return result(['the limits table is not an object']);
  if (obj.v !== 1) errors.push('v is not 1');
  if (!Array.isArray(obj.lines)) return result([...errors, 'lines is not an array']);
  const seen = new Set();
  for (const line of obj.lines) {
    const need = line && typeof line === 'object' ? line.need : undefined;
    const tag = 'line ' + JSON.stringify(need);
    if (!NEEDS_WORDS.includes(need) || need === NEED_OTHER) { errors.push(tag + ': need is not a word that takes a line'); continue; }
    if (seen.has(need)) errors.push(tag + ': a second line for ' + need);
    seen.add(need);
    if (!filled(line.knows)) errors.push(tag + ': knows is empty');
    if (!filled(line.outcome)) errors.push(tag + ': outcome is empty');
    if (need !== NEED_SANDBOX) {
      if (line.refusals !== undefined) errors.push(tag + ': only the sandbox line carries refusals');
      continue;
    }
    if (!Array.isArray(line.refusals) || line.refusals.length === 0) { errors.push(tag + ': refusals is empty'); continue; }
    for (const r of line.refusals) {
      for (const key of REFUSAL_KEYS) {
        if (!r || !filled(r[key])) errors.push(tag + ': a refusal has no ' + key);
      }
    }
  }
  for (const word of NEEDS_WORDS) {
    if (word !== NEED_OTHER && !seen.has(word)) errors.push('line ' + JSON.stringify(word) + ': missing');
  }
  return result(errors);
}

function loadLimits(file = LIMITS_PATH) {
  const table = JSON.parse(fs.readFileSync(file, 'utf8'));
  const checked = validateLimits(table);
  if (!checked.ok) throw new Error('limits table ' + file + ' is not valid: ' + checked.errors.join('; '));
  return table;
}

function refusalsOf(table) {
  const line = ((table && table.lines) || []).find((l) => l.need === NEED_SANDBOX);
  return line && Array.isArray(line.refusals) ? line.refusals.map(({ name, pattern, note }) => ({ name, pattern, note })) : [];
}

const posix = (p) => p.replace(/\\/g, '/');

// Whether a failure block's file (failing-output.js) is `candidate`, a path inside the working copy `workDir`: the file as
// written, or the path inside it when the block names it by an absolute path under it. The collector keeps only the last
// MAX_NAME characters of a block's file, so a longer path is matched by that tail.
function namesFile(file, candidate, workDir) {
  const named = posix(file);
  const root = typeof workDir === 'string' && workDir !== '' ? posix(workDir).replace(/\/+$/, '') + '/' : null;
  return [posix(candidate), ...(root ? [root + posix(candidate)] : [])]
    .some((full) => full === named || (named.length === MAX_NAME && full.length > MAX_NAME && full.endsWith(named)));
}

// The sandbox refusal a test's own failing output shows (#7016): the first refusal of the table whose pattern is in a failure
// block whose file is one the item changed (a block with no file never counts), as namesFile reads it in `workDir`, the working
// copy the test ran in. The note is the table's, never composed here.
function sandboxRefusal({ output, changed, refusals, workDir }) {
  if (typeof output !== 'string' || !Array.isArray(changed) || !Array.isArray(refusals)) return null;
  const collector = createFailureCollector({ limit: Math.max(2 * output.length, 1) }); // a kept block counts its file name too: twice the output holds every block whole
  collector.feed(output);
  for (const block of collector.result().blocks) {
    if (block.file === '(file not named)') continue;
    if (!changed.some((c) => namesFile(block.file, c, workDir))) continue;
    const lines = block.text.split('\n');
    const hit = refusals.find((r) => lines.some((line) => line.includes(r.pattern)));
    if (hit) return hit;
  }
  return null;
}

module.exports = { LIMITS_PATH, parseNeeds, validateLimits, loadLimits, refusalsOf, namesFile, sandboxRefusal };
