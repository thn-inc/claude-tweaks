'use strict';

// The day's "not routed" notice (#6631): one file per UTC day beside the cost log,
// `<commonDir>/claude-tweaks-test-costs/notice-<UTC day>.json`, saying whether the last
// NOTICE_WINDOW_DAYS days held `unrouted` test calls. The first caller of the day computes the answer and
// creates the file; every later call reads it back, so the answer is frozen for the day.
//
// Creation is exclusive and crash safe: the answer is written to `notice-<day>.json.tmp-<pid>-<hex>` in the
// same directory and `fs.linkSync`ed to the final name (link fails with EEXIST when another process won),
// then the temp is unlinked either way. A reader therefore never sees a half-written notice file; a creator
// that dies leaves only a temp, which retention (log.js DAY_RE) prunes after 30 days.
//
// A day file that is empty, unparseable or `v !== 1` gives answer null and is never rewritten.
// Nothing here throws.
//
// Consumed cost-log fields: v (readLines drops v !== 1), at, event, spelling.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readLines: defaultReadLines, dayOf, pruneOld, LOG_DIR } = require('./log');
const { commonDirFor } = require('./totals');
const { readTestRuns: defaultReadTestRuns, splitWords } = require('../test-runs/declared');
const { mainCheckoutRoot } = require('../hooks/worktree-detect');

const NOTICE_WINDOW_DAYS = 14;
const MAX_SPELLINGS = 3;
const SPELLING_CUT = 80;
const DAY_MS = 86400000;

function startsWithWords(words, prefix) {
  return prefix.length > 0 && prefix.length <= words.length && prefix.every((w, i) => w === words[i]);
}

// Whitespace and control characters collapse to single spaces (a newline would break the printed line),
// then the cut never splits a surrogate pair.
function cutSpelling(s) {
  const flat = s.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length <= SPELLING_CUT ? flat : chars.slice(0, SPELLING_CUT).join('').trimEnd();
}

function computeNotRouted(lines, nowMs, testRuns) {
  const none = { count: 0, spellings: [] };
  if (testRuns && testRuns.status === 'declined') return none;
  const ignored = testRuns && testRuns.status === 'declared' && Array.isArray(testRuns.ignore)
    ? testRuns.ignore.map((e) => splitWords(e)).filter((w) => w.length > 0)
    : [];
  const floor = nowMs - NOTICE_WINDOW_DAYS * DAY_MS;
  const tally = new Map();
  let count = 0;
  for (const l of Array.isArray(lines) ? lines : []) {
    if (!l || l.event !== 'unrouted' || typeof l.spelling !== 'string') continue;
    if (!(Date.parse(l.at) >= floor)) continue;
    const words = splitWords(l.spelling);
    if (ignored.some((prefix) => startsWithWords(words, prefix))) continue;
    count += 1;
    const cut = cutSpelling(l.spelling);
    tally.set(cut, (tally.get(cut) || 0) + 1);
  }
  // Map iteration order is first-seen order and sort is stable, so ties keep first seen.
  const spellings = [...tally.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SPELLINGS)
    .map(([s]) => s);
  return { count, spellings };
}

function parseAnswer(text) {
  try {
    const o = JSON.parse(text);
    const n = o && o.notRouted;
    if (!o || o.v !== 1 || typeof o.at !== 'string' || !n || !Number.isInteger(n.count) || n.count < 0 || !Array.isArray(n.spellings) || !n.spellings.every((x) => typeof x === 'string')) return null;
    return { v: 1, at: o.at, notRouted: { count: n.count, spellings: n.spellings } };
  } catch (_) {
    return null;
  }
}

function ensureDayNotice(opts) {
  const o = opts || {};
  const impl = o.fsImpl || fs;
  const failed = { created: false, answer: null };
  try {
    const commonDir = commonDirFor(o.from);
    if (!commonDir) return failed;
    const now = o.now instanceof Date ? o.now : new Date();
    const day = dayOf(now.toISOString());
    const dir = path.join(commonDir, LOG_DIR);
    const file = path.join(dir, `notice-${day}.json`);

    let existing;
    try {
      existing = impl.readFileSync(file, 'utf8');
    } catch (e) {
      if (!e || e.code !== 'ENOENT') return failed;
    }
    if (existing !== undefined) return { created: false, answer: parseAnswer(existing) };

    const read = o.readLines || defaultReadLines;
    const testRuns = (o.readTestRuns || defaultReadTestRuns)(mainCheckoutRoot(o.from), {});
    const from = dayOf(new Date(now.getTime() - NOTICE_WINDOW_DAYS * DAY_MS).toISOString());
    const lines = read(commonDir, { from, to: day });
    const answer = { v: 1, at: now.toISOString(), notRouted: computeNotRouted(lines, now.getTime(), testRuns) };

    impl.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    let linked = false;
    try {
      impl.writeFileSync(tmp, JSON.stringify(answer) + '\n', { flag: 'wx' });
      try {
        impl.linkSync(tmp, file);
        linked = true;
      } catch (e) {
        if (!e || e.code !== 'EEXIST') throw e;
      }
    } finally {
      try {
        impl.unlinkSync(tmp);
      } catch (_) {
        // best effort: a leftover temp is pruned by retention
      }
    }
    if (linked) {
      // A repository with no cost-log lines never reaches appendRunLine's prune, so the notice files age out here.
      try { pruneOld(dir, day, impl); } catch (_) { /* best effort */ }
      return { created: true, answer };
    }
    // Lost the race: the winner's file is complete (linked whole), read it back.
    return { created: false, answer: parseAnswer(impl.readFileSync(file, 'utf8')) };
  } catch (_) {
    return failed;
  }
}

function spellingsText(answer) {
  return answer.notRouted.spellings.join('; ');
}

function hasCalls(answer) {
  return Boolean(answer && answer.notRouted && answer.notRouted.count > 0);
}

function sessionStartLine(answer) {
  if (!hasCalls(answer)) return null;
  return `claude-tweaks: test commands were typed that this repository's declaration does not cover (last ${NOTICE_WINDOW_DAYS} days: ${answer.notRouted.count} call(s); e.g. ${spellingsText(answer)}). Relay this once in your first reply; do not act on it.`;
}

function closingLine(answer) {
  if (!hasCalls(answer)) return null;
  return `Not routed: ${answer.notRouted.count} test call(s) in the last ${NOTICE_WINDOW_DAYS} days did not go through the test path (e.g. ${spellingsText(answer)}). This line is for the maintainer: add the spellings to \`testRuns\` or \`ignore\` in \`.claude-tweaks/verify-scope.json\`; do not edit the declaration in this run.`;
}

module.exports = { NOTICE_WINDOW_DAYS, computeNotRouted, ensureDayNotice, sessionStartLine, closingLine };
