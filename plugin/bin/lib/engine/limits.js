'use strict';
// The engine's limits table (#7016): plugin/engine/limits.json as data, and the `Needs:` line a builder writes
// to name a limit. The closed list of words is shapes.NEEDS_WORDS; `other` is the open entry and has no line.
const fs = require('node:fs');
const path = require('node:path');
const { NEEDS_WORDS, NEED_GITHUB, NEED_SANDBOX, result } = require('./shapes');
const { createFailureCollector } = require('./failing-output');

const LIMITS_PATH = path.join(__dirname, '..', '..', '..', 'engine', 'limits.json');
const OPEN_WORD = 'other';
const PREFIX = 'Needs: ';
const DONE_WHEN = '; done-when: ';
const REFUSAL_KEYS = ['name', 'pattern', 'note'];

const filled = (v) => typeof v === 'string' && v.trim() !== '';

function parseNeeds(line) {
  const text = typeof line === 'string' ? line.replace(/\r?\n$/, '') : '';
  if (!text.startsWith(PREFIX)) return { ok: false, error: 'A Needs line starts with "Needs: " and a word.' };
  const rest = text.slice(PREFIX.length);
  const space = rest.indexOf(' ');
  const need = space === -1 ? rest : rest.slice(0, space);
  if (!NEEDS_WORDS.includes(need)) return { ok: false, error: 'Needs: "' + need + '" is not one of ' + NEEDS_WORDS.join(', ') + '.' };
  let words = space === -1 ? '' : rest.slice(space + 1).trim();
  let doneWhen = null;
  if (need === NEED_GITHUB) {
    const at = words.lastIndexOf(DONE_WHEN);
    const before = at === -1 ? '' : words.slice(0, at);
    if (at === -1) return { ok: false, error: 'Needs: github ends with "; done-when: yes" or "; done-when: no".' };
    const value = words.slice(at + DONE_WHEN.length);
    if (value !== 'yes' && value !== 'no') return { ok: false, error: 'Needs: github done-when is yes or no, not "' + value + '".' };
    doneWhen = value === 'yes';
    words = before.trim();
  }
  if (words === '') return { ok: false, error: 'Needs: ' + need + ' says what it needs in words.' };
  return { ok: true, need, words, doneWhen };
}

function validateLimits(obj) {
  const errors = [];
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return result(['the limits table is not an object']);
  if (obj.v !== 1) errors.push('v is not 1');
  if (!Array.isArray(obj.lines)) return result([...errors, 'lines is not an array']);
  const seen = new Set();
  for (const line of obj.lines) {
    const need = line && typeof line === 'object' ? line.need : undefined;
    const tag = 'line ' + JSON.stringify(need);
    if (!NEEDS_WORDS.includes(need) || need === OPEN_WORD) { errors.push(tag + ': need is not a word that takes a line'); continue; }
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
    if (word !== OPEN_WORD && !seen.has(word)) errors.push('line ' + JSON.stringify(word) + ': missing');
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

// The sandbox refusal a test's own failing output shows (#7016): the first refusal of the table whose pattern is in a failure
// block whose file is one the item changed (a block with no file never counts). `workDir` is the working copy the test ran in:
// a file named by an absolute path under it is read as the path inside it. The note is the table's, never composed here.
function sandboxRefusal({ output, changed, refusals, workDir }) {
  if (typeof output !== 'string' || !Array.isArray(changed) || !Array.isArray(refusals)) return null;
  const posix = (p) => p.replace(/\\/g, '/');
  const root = typeof workDir === 'string' && workDir !== '' ? posix(workDir).replace(/\/+$/, '') + '/' : null;
  const collector = createFailureCollector({ limit: Math.max(2 * output.length, 1) }); // a kept block counts its file name too: twice the output holds every block whole
  collector.feed(output);
  for (const block of collector.result().blocks) {
    let file = posix(block.file);
    if (file === '(file not named)') continue;
    if (root && file.startsWith(root)) file = file.slice(root.length);
    if (!changed.some((c) => posix(c) === file)) continue;
    const lines = block.text.split('\n');
    const hit = refusals.find((r) => lines.some((line) => line.includes(r.pattern)));
    if (hit) return hit;
  }
  return null;
}

module.exports = { LIMITS_PATH, parseNeeds, validateLimits, loadLimits, refusalsOf, sandboxRefusal };
