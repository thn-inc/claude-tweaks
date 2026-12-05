'use strict';

// Pure classifier for a declared test command's arguments (#6629). No fs: `exists` is injected.
//
// classify({ words, entry, testFiles, exists, cwdRel, root }) -> { scope, files, reason }
//   scope  'quick' | 'subset' | 'whole' | 'unknown'
//   words  the arguments after the declared `run`; entry the declared command ({ picksFiles, from })
//   testFiles  root-relative POSIX paths; exists(rootRelPath) -> 'file' | 'dir' | null
//   cwdRel  the call's folder relative to the root ('' at the root)
//   root  the absolute repo root. An absolute word under it maps to its root-relative form and is then
//         an ordinary path word; an absolute word outside it (or any, without a root) is unmatched.
//   A bare `--` is a separator, not an option: it only clears a pending option, so the word after it is
//   classified normally (a `-x` word after it is still an option, as in `npm test -- --full`).
// laneOf(scope) maps a scope to the lane that runs it.
// slowFileMs / demoteSlow apply the slow-file rule over cost-log lines (readLines output).

const path = require('path');

const { QUICK_MAX_FILES } = require('../suite-slot');
const SLOW_MS = 30000;
const WINDOW_MS = 172800000;
const LAST_RUNS = 5;

const ABSOLUTE_WIN32 = /^(?:[A-Za-z]:[\\/]|\\\\)/;

function isAbsoluteWord(word) {
  return word.startsWith('/') || ABSOLUTE_WIN32.test(word);
}

// The root-relative POSIX form of a word, or null when an absolute word lies outside root.
function resolveWord(word, base, root) {
  if (isAbsoluteWord(word)) {
    if (typeof root !== 'string' || root === '') return null;
    const flavor = ABSOLUTE_WIN32.test(word) ? path.win32 : path.posix;
    const rel = flavor.relative(root, word);
    if (rel === '..' || rel.startsWith('..' + flavor.sep) || flavor.isAbsolute(rel)) return null;
    return rel.replace(/\\/g, '/');
  }
  const joined = path.posix.normalize(path.posix.join(base || '', word.replace(/\\/g, '/')));
  return joined === '.' ? '' : joined;
}

// The declared test files a bare word names through an existing path, or [].
function namedByPath(word, base, root, testFiles, exists) {
  const rel = resolveWord(word, base, root);
  if (rel === null) return [];
  const kind = exists(rel);
  if (kind === 'file') return testFiles.filter((f) => f === rel);
  if (kind === 'dir') return testFiles.filter((f) => rel === '' || f.startsWith(rel + '/'));
  return [];
}

function classify({ words, entry, testFiles, exists, cwdRel, root }) {
  const ws = Array.isArray(words) ? words : [];
  const tests = Array.isArray(testFiles) ? testFiles : [];
  const e = entry || {};
  const base = e.from ? e.from : (cwdRel || '');
  const named = new Set();
  let unmatchedWord = null;
  let unmatchedOption = null;
  let namedSomething = false;
  let prevOption = null;

  for (const w of ws) {
    const word = String(w);
    if (word === '--') {
      prevOption = null;
      continue;
    }
    if (word.startsWith('-')) {
      prevOption = word.includes('=') ? null : word;
      continue;
    }
    namedSomething = true;
    let hits = namedByPath(word, base, root, tests, exists);
    if (hits.length === 0 && prevOption === null && !isAbsoluteWord(word)) hits = tests.filter((f) => f.includes(word));
    if (hits.length > 0) {
      for (const f of hits) named.add(f);
    } else if (prevOption !== null) {
      if (unmatchedOption === null) unmatchedOption = `${prevOption} ${word}`;
    } else if (unmatchedWord === null) {
      unmatchedWord = word;
    }
    prevOption = null;
  }

  const files = tests.filter((f) => named.has(f));
  const unmatchedReason = () => {
    if (unmatchedWord !== null) return `test-run: subset lane: ${unmatchedWord} is not a test file of this repository (testRuns.files).`;
    if (unmatchedOption !== null) return `test-run: subset lane: ${unmatchedOption} names no test file. Name the test file as well for the quick lane.`;
    return null;
  };

  if (files.length === 0) {
    if (!namedSomething) return { scope: e.picksFiles ? 'unknown' : 'whole', files: [], reason: null };
    return { scope: 'unknown', files: [], reason: unmatchedReason() };
  }
  if (files.length <= QUICK_MAX_FILES) return { scope: 'quick', files, reason: null };
  if (files.length >= tests.length) return { scope: 'whole', files, reason: null };
  return {
    scope: 'subset',
    files,
    reason: unmatchedReason() || `test-run: subset lane: the arguments name ${files.length} test files, more than ${QUICK_MAX_FILES} for the quick lane.`,
  };
}

function laneOf(scope) {
  if (scope === 'quick') return 'quick';
  if (scope === 'whole') return 'full';
  return 'subset';
}

// Median wall time of the file's last five single-file quick runs in the two days before nowMs,
// or null when there are none.
function slowFileMs(file, lines, nowMs) {
  if (!Array.isArray(lines)) return null;
  const mine = lines
    .filter((l) => l && l.tool === 'test-run' && l.event === 'run' && l.scope === 'quick' && l.fileCount === 1
      && Array.isArray(l.files) && l.files[0] === file
      && typeof l.wallMs === 'number'
      && Date.parse(l.at) >= nowMs - WINDOW_MS)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-LAST_RUNS);
  if (mine.length === 0) return null;
  const ms = mine.map((l) => l.wallMs).sort((a, b) => a - b);
  const mid = ms.length >> 1;
  return ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2;
}

function demoteSlow({ result, lines, nowMs }) {
  if (!result || result.scope !== 'quick' || !Array.isArray(lines)) return result;
  for (const file of result.files) {
    const ms = slowFileMs(file, lines, nowMs);
    if (ms !== null && ms > SLOW_MS) {
      return {
        scope: 'subset',
        files: result.files,
        reason: `test-run: subset lane: ${file} runs ${Math.round(ms / 1000)} s, too long for the quick lane.`,
      };
    }
  }
  return result;
}

module.exports = { classify, laneOf, slowFileMs, demoteSlow, SLOW_MS };
