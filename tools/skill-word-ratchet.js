'use strict';
// tools/skill-word-ratchet.js: the pure core of the skill word ratchet (#6521). A growth-only limit on the word count of each
// plugin/skills/*/SKILL.md: counting, parsing the baseline file, checking counts against it, and lowering it. No I/O here, so
// the CLI and the tests share one set of rules.
//
//   const { countWords, parseBaseline, checkFiles, lowerBaseline } = require('./skill-word-ratchet');
//
// Baseline lines are `<path> <limit>` or `<path> <limit> exception <YYYY-MM-DD>: <reason>`; `#` lines and blank lines are
// comments. A count above its limit (or a path with no line, limit 0) is a failure; a count below it, or a line whose file is
// gone, is stale and lowerBaseline() rewrites it. Equal is neither.
// Exit codes: none (a library); the CLI that wraps it owns them.

const BASELINE_REL = 'tools/skill-word-baseline.txt';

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
    if (file === null) return fail('expected "<path> <limit>" or "<path> <limit> exception YYYY-MM-DD: reason"');
    const m = /^(\S+) (\d+)(?: exception (\S+?):(?: (.*))?)?$/.exec(raw.replace(/[ \t]+$/, ''));
    if (!m) {
      if (/^\S+ \d+ exception\b/.test(raw)) return fail('an exception line needs "exception YYYY-MM-DD: reason"');
      return fail('expected "<path> <limit>" or "<path> <limit> exception YYYY-MM-DD: reason"');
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

module.exports = { BASELINE_REL, countWords, parseBaseline, checkFiles, lowerBaseline };
