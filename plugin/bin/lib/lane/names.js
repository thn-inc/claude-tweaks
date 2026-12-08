'use strict';
// Lane command names (#6855): one name per command of a Bash call, the stored key of the lane's
// weights table. A change to these rules is a change to the table's contract (made by
// expand-contract): every learned row stays under its old name. commandsOf runs in the hook before
// every Bash call, so it starts no process and requires only fs, path and the shell walker.
const fs = require('fs');
const path = require('path');
const { forEachShellSegment, dropRedirections } = require('../hooks/git-command');

const SEPARATOR = ' \u00b7 ';
const OUTSIDE = '<outside>';
const FILES = '<files>';
const NUMBER = '<n>';

const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const DIGITS_RE = /\d+/g;
const BLANKS_RE = /\s+/;
const LEAD_DIRECTORY_WORDS = new Set(['cd', 'pushd', 'popd']);

function displayName(folder, words) {
  return folder + SEPARATOR + words.join(' ');
}

// The folder a command runs in, relative to the worktree root in / form; <outside> when the walker
// could not place it or it lies outside the worktree.
function folderOf(effCwd, worktreeRoot, pathImpl) {
  if (effCwd === null || !worktreeRoot) return OUTSIDE;
  const rel = pathImpl.relative(worktreeRoot, effCwd);
  if (rel === '') return '.';
  if (rel === '..' || rel.startsWith('..' + pathImpl.sep) || pathImpl.isAbsolute(rel)) return OUTSIDE;
  return rel.split(pathImpl.sep).join('/');
}

// A bare backtick, or a bare $( that is not $(( arithmetic, anywhere in the segment's raw words.
function hasBareSubstitution(quoting) {
  for (let i = 0; i < quoting.raw.length; i += 1) {
    const raw = quoting.raw[i];
    const kinds = quoting.spanKinds[i];
    for (let j = 0; j < raw.length; j += 1) {
      if (kinds[j] !== 'b') continue;
      if (raw[j] === '`') return true;
      if (raw[j] === '$' && raw[j + 1] === '(' && kinds[j + 1] === 'b' && raw[j + 2] !== '(') return true;
    }
  }
  return false;
}

function isLeadAssignment(raw, kinds) {
  const m = ASSIGNMENT_RE.exec(raw);
  if (!m) return false;
  for (let j = 0; j < m[0].length; j += 1) if (kinds[j] !== 'b') return false;
  return true;
}

// Words in order, each run of neighbouring path words collapsed to one <files>.
function collapse(words, isPath) {
  const out = [];
  for (let i = 0; i < words.length; i += 1) {
    if (isPath(words[i], i)) {
      if (out[out.length - 1] !== FILES) out.push(FILES);
    } else out.push(words[i]);
  }
  return out;
}

const numbered = (w) => (w === FILES ? w : w.replace(DIGITS_RE, NUMBER));

function commandsOf(callText, { cwd, worktreeRoot, exists = fs.existsSync, pathImpl = path } = {}) {
  let start = cwd;
  try { start = fs.realpathSync(cwd); } catch { start = cwd; }
  const segments = [];
  let whole = false;
  forEachShellSegment(callText, start, (t, effCwd, quoting, again) => {
    if (whole) return;
    if (hasBareSubstitution(quoting)) { whole = true; return; }
    if (!again) segments.push({ t, effCwd, quoting });
  }, { pathImpl });
  if (whole) {
    const folder = folderOf(start, worktreeRoot, pathImpl);
    const words = String(callText).split(BLANKS_RE).filter(Boolean).map(numbered);
    return [{ name: displayName(folder, words), folder, words }];
  }
  const out = [];
  for (const { t, effCwd, quoting } of segments) {
    let kept = dropRedirections(t.map((_, i) => i), quoting);
    let lead = 0;
    while (lead < kept.length && isLeadAssignment(quoting.raw[kept[lead]], quoting.spanKinds[kept[lead]])) lead += 1;
    kept = kept.slice(lead);
    if (kept.length === 0 || LEAD_DIRECTORY_WORDS.has(t[kept[0]])) continue;
    const isPathPiece = (w, first) => !first && !w.startsWith('-') && (w.includes('/') || w.includes('.'))
      && effCwd !== null && exists(pathImpl.resolve(effCwd, w));
    const words = [];
    for (const [n, i] of kept.entries()) {
      const w = t[i];
      // A word holding blanks is always split and judged piece by piece (#6855 Planning Decisions).
      const one = BLANKS_RE.test(w)
        ? collapse(w.split(BLANKS_RE).filter(Boolean), (p) => isPathPiece(p, false)).join(' ')
        : (isPathPiece(w, n === 0) ? FILES : w);
      if (one === '') continue;
      if (one === FILES && words[words.length - 1] === FILES) continue;
      words.push(one);
    }
    const final = words.map(numbered);
    const folder = folderOf(effCwd, worktreeRoot, pathImpl);
    out.push({ name: displayName(folder, final), folder, words: final });
  }
  return out;
}

module.exports = { commandsOf, displayName, SEPARATOR, OUTSIDE, FILES, NUMBER };
