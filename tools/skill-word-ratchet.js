'use strict';
// tools/skill-word-ratchet.js: the pure core of the skill word ratchet (#6521). A growth-only limit on the word count of each
// plugin/skills/*/SKILL.md: counting, parsing the baseline file, checking counts against it, and lowering it. The core
// functions below do no I/O, so the CLI and the tests share one set of rules.
//
//   const { countWords, parseBaseline, checkFiles, lowerBaseline } = require('./skill-word-ratchet');
//
// Baseline lines are `<path> <limit>` or `<path> <limit> exception <YYYY-MM-DD>: <reason>`; `#` lines and blank lines are
// comments. A count above its limit (or a path with no line, limit 0) is a failure; a count below it, or a line whose file is
// gone, is stale and lowerBaseline() rewrites it. Equal is neither. The real-checkout run and the CLI sit below the core.
//   node tools/skill-word-ratchet.js [--root <dir>] [--baseline <file>] [--write-baseline]
// Exit codes: 0 pass (or baseline written); 1 a failure or a baseline error; 2 usage. Seam: run(argv, deps).

const fs = require('node:fs');
const path = require('node:path');
const { writeFileAtomic } = require('../plugin/bin/lib/atomic-write');
const { listSkillDirs } = require('../plugin/bin/lib/skill-audit/skill-catalog');

const BASELINE_REL = 'tools/skill-word-baseline.txt';
const EXPECTED_FORMAT = 'expected "<path> <limit>" or "<path> <limit> exception YYYY-MM-DD: reason"';

// ASCII whitespace only, as `wc -w` counts: a no-break space is part of a word.
function countWords(text) {
  const m = String(text).match(/[^ \t\n\r\f\v]+/g);
  return m ? m.length : 0;
}

function isCalendarDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function isComment(line) {
  return line.trim() === '' || line.startsWith('#');
}

// The path a data line starts with: the one rule parseBaseline and lowerBaseline share. Leading whitespace matches nothing.
function linePath(raw) {
  const m = /^(\S+) /.exec(raw);
  return m ? m[1] : null;
}

function parseBaseline(text, display = BASELINE_REL) {
  const entries = new Map();
  const errors = [];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    if (isComment(raw)) return;
    const line = i + 1;
    const fail = (what) => errors.push(`${display}:${line}: ${what}`);
    const file = linePath(raw);
    if (file === null) return fail(EXPECTED_FORMAT);
    const m = /^(\S+) (\d+)(?: exception (\S+?):(?: (.*))?)?$/.exec(raw.replace(/[ \t]+$/, ''));
    if (!m) {
      if (/^\S+ \d+ exception\b/.test(raw)) return fail('an exception line needs "exception YYYY-MM-DD: reason"');
      return fail(EXPECTED_FORMAT);
    }
    const [, , limit, date, reason] = m;
    if (entries.has(file)) return fail(`duplicate line for ${file}`);
    let exception = null;
    if (date !== undefined) {
      if (!isCalendarDate(date)) return fail(`"${date}" is not a calendar date (YYYY-MM-DD)`);
      if (!reason || reason.trim() === '') return fail('an exception needs a reason after the date');
      exception = { date, reason: reason.trim() };
    }
    entries.set(file, { limit: Number(limit), exception, line });
  });
  return { entries, errors };
}

function checkFiles({ counts, entries, display = BASELINE_REL }) {
  const failures = [];
  const stale = [];
  for (const [file, count] of counts) {
    const entry = entries.get(file);
    if (!entry) {
      failures.push({
        path: file, limit: 0, count,
        message: `${file}: ${count} words, limit 0 (no baseline line). Add this line to ${display}: "${file} ${count}"`,
      });
    } else if (count > entry.limit) {
      failures.push({
        path: file, limit: entry.limit, count,
        message: `${file}: ${count} words, limit ${entry.limit}. Move the new text into a check or delete it, or allow it with this line in ${display}: "${file} ${count} exception YYYY-MM-DD: reason"`,
      });
    } else if (count < entry.limit) {
      stale.push({ path: file, limit: entry.limit, count });
    }
  }
  for (const [file, entry] of entries) {
    if (!counts.has(file)) stale.push({ path: file, limit: entry.limit, count: null });
  }
  return { failures, stale };
}

function lowerBaseline(text, stale) {
  const byPath = new Map(stale.map((s) => [s.path, s.count]));
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    if (isComment(raw)) { out.push(raw); continue; }
    const file = linePath(raw);
    if (file === null || !byPath.has(file)) { out.push(raw); continue; }
    const count = byPath.get(file);
    if (count !== null) out.push(`${file} ${count}`);
  }
  return out.join('\n');
}

// --- real checkout: counting, the check-and-lower run, and the CLI ---

function skillCounts(root) {
  const counts = new Map();
  for (const name of listSkillDirs(path.join(root, 'plugin'))) {
    const text = fs.readFileSync(path.join(root, 'plugin', 'skills', name, 'SKILL.md'), 'utf8');
    counts.set(`plugin/skills/${name}/SKILL.md`, countWords(text));
  }
  return counts;
}

// The CI rule the real-checkout run uses: `CI` non-empty means CI, so nothing is written.
function isCi(env) {
  return Boolean(env.CI);
}

function displayPath(root, baselinePath) {
  const rel = path.relative(root, baselinePath);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return baselinePath;
  return rel.split(path.sep).join('/');
}

function runRatchet({ root, baselinePath, ci, writeFile = writeFileAtomic }) {
  const display = displayPath(root, baselinePath);
  const result = { failures: [], stale: [], errors: [], wrote: false, writeError: null };
  let text;
  try { text = fs.readFileSync(baselinePath, 'utf8'); } catch (e) {
    result.errors.push(e.code === 'ENOENT' ? `${display}: baseline file not found` : `${display}: cannot read the baseline file (${e.message})`);
    return result;
  }
  const parsed = parseBaseline(text, display);
  result.errors.push(...parsed.errors);
  const checked = checkFiles({ counts: skillCounts(root), entries: parsed.entries, display });
  result.failures = checked.failures;
  result.stale = checked.stale;
  if (!ci && result.stale.length > 0 && result.errors.length === 0) {
    try {
      writeFile(baselinePath, lowerBaseline(text, result.stale));
      result.wrote = true;
    } catch (e) {
      result.writeError = e && e.message ? e.message : String(e);
    }
  }
  return result;
}

const HEADER = [
  '# Growth-only word limits for plugin/skills/*/SKILL.md (#6521). One line per skill file:',
  '#   <path> <limit>',
  '# A SKILL.md with more words than its limit fails the check; a path with no line has limit 0.',
  '# Lowering is automatic: a local run rewrites a line whose file shrank (CI never writes).',
  '# To allow a deliberate increase, set the limit to the new count and add an exception:',
  '#   <path> <limit> exception YYYY-MM-DD: <reason>',
  '# --write-baseline is for creating the initial file only: it raises every limit to the current count and discards every exception.',
  '',
].join('\n');

const USAGE = 'usage: node tools/skill-word-ratchet.js [--root <dir>] [--baseline <file>] [--write-baseline]\n';

function parseArgs(argv) {
  const opts = { root: null, baseline: null, writeBaseline: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--write-baseline') { opts.writeBaseline = true; continue; }
    if (flag !== '--root' && flag !== '--baseline') return { error: `unknown argument: ${flag}` };
    const value = argv[i + 1];
    if (typeof value !== 'string' || !value || value.startsWith('--')) return { error: `${flag} needs a value` };
    i++;
    if (flag === '--root') opts.root = value; else opts.baseline = value;
  }
  return { opts };
}

function run(argv, deps = {}) {
  const stdout = deps.stdout || ((s) => process.stdout.write(s));
  const stderr = deps.stderr || ((s) => process.stderr.write(s));
  if (argv.includes('--help') || argv.includes('-h')) { stdout(USAGE); return 0; }
  const parsed = parseArgs(argv);
  if (parsed.error) { stderr(`skill-word-ratchet: ${parsed.error}\n${USAGE}`); return 2; }
  const root = path.resolve(parsed.opts.root || path.join(__dirname, '..'));
  const baselinePath = path.resolve(parsed.opts.baseline || path.join(root, BASELINE_REL));

  if (parsed.opts.writeBaseline) {
    const lines = [...skillCounts(root)].map(([file, count]) => `${file} ${count}`);
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    (deps.writeFile || writeFileAtomic)(baselinePath, `${HEADER}${lines.join('\n')}\n`);
    stdout(`wrote ${lines.length} limits to ${displayPath(root, baselinePath)}\n`);
    return 0;
  }

  // The CLI never lowers: a lowering write is the test's job (AC2.3), so check mode stays read-only.
  const r = runRatchet({ root, baselinePath, ci: true, writeFile: deps.writeFile });
  for (const e of r.errors) stdout(`${e}\n`);
  for (const f of r.failures) stdout(`${f.message}\n`);
  for (const s of r.stale) {
    stdout(s.count === null ? `stale: ${s.path} no longer exists (limit ${s.limit})\n` : `stale: ${s.path} is ${s.count} words, below its limit ${s.limit}\n`);
  }
  return r.errors.length === 0 && r.failures.length === 0 ? 0 : 1;
}

if (require.main === module) {
  let code;
  try { code = run(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`skill-word-ratchet: ${e && e.message ? e.message : e}\n`);
    code = 1;
  }
  process.exitCode = code;
}

module.exports = { BASELINE_REL, countWords, parseBaseline, checkFiles, lowerBaseline, skillCounts, isCi, runRatchet, run };
