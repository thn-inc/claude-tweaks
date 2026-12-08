'use strict';
// Lane command names (#6855): one name per command of a Bash call, the stored key of the lane's
// weights table. A change to these rules is a change to the table's contract (made by
// expand-contract): every learned row stays under its old name. commandsOf runs in the hook before
// every Bash call, so it starts no process and requires only fs, path and the shell walker.
const fs = require('fs');
const path = require('path');
const { forEachShellSegment, dropRedirections, COMPOUND_KEYWORDS } = require('../hooks/git-command');

const SEPARATOR = ' \u00b7 ';
const OUTSIDE = '<outside>';
const FILES = '<files>';
const NUMBER = '<n>';

const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const DIGITS_RE = /\d+/g;
const BLANKS_RE = /\s+/;
const LEAD_DIRECTORY_WORDS = new Set(['cd', 'pushd', 'popd']);
// Compound-command structure words, built from the walker's own list: a leading opener is dropped,
// a loop or case header is no command, and a segment of closers alone is no command.
const HEADER_WORDS = new Set(['for', 'case', 'select']);
const CLOSER_WORDS = new Set([...COMPOUND_KEYWORDS.filter((w) => ['done', 'fi', 'esac', 'in'].includes(w)), '}', ')']);
const OPENER_WORDS = new Set([...COMPOUND_KEYWORDS.filter((w) => !CLOSER_WORDS.has(w) && !HEADER_WORDS.has(w)), '!', '{', '(']);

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

// An arithmetic command word: `((…))`, or the C-style loop header `for((…`. The walker splits a
// header into segments of their own at `;`, `&&`, `||` and `|`, and drops its closing `))`, so every
// segment after `for((` up to the body's opener (a bare `do` or `{`) is no command. The search for
// that opener stops at a segment that starts another compound command (an opener after it is that
// command's). The walker also strips a `{` that starts a segment (`for((…)); { npm test; }`, or a
// newline before the `{`), so a brace body can show no opener: then the header is taken to be the
// `for((` piece and at most the two after it (its `;`-split shape) whose first word looks arithmetic
// (it holds one of = < > + - * / % ! & | ^, or is all digits; a piece of assignments alone counts),
// stopping early at a plain command word or a compound start. A word holding none of = < > + * % ! & | ^
// that starts with ./, ../, / or ~/ or holds two letters, -, two letters (`./run.sh`, `/usr/bin/env`,
// `docker-compose`) never looks arithmetic. A header with an empty piece (`for((;;))`, whose empty
// pieces the walker hands as no segment) thus names its body. Residual limits, invisible in the
// segments: a header split at `&&`, `||` or `|` and followed by a stripped brace leaks its pieces
// after the second, and a piece that is a bare name (`i` of `i|=1`) leaks; right after a header with
// an empty piece and a stripped brace, a header piece subtracting multi-letter names
// (`for((;max-cur;cur++))`) leaks, and a body command whose first word holds an operator character
// (`g++`, `! cmd`) is skipped as a header piece.
const ARITHMETIC_RE = /^(?:for)?\(\(/;
const BODY_OPENERS = new Set(['do', '{']);
const COMPOUND_STARTS = new Set(['if', 'while', 'until', ...HEADER_WORDS]);
const HEADER_PIECES = 2;
const ARITHMETIC_PIECE_RE = /[=<>+\-*/%!&|^]|^\d+$/;
const OPERATOR_RE = /[=<>+*%!&|^]/;
const COMMAND_SHAPE_RE = /^(?:\.{1,2}\/|\/|~\/)|[A-Za-z]{2}-[A-Za-z]{2}/;
const looksArithmetic = (w) => ARITHMETIC_PIECE_RE.test(w) && (OPERATOR_RE.test(w) || !COMMAND_SHAPE_RE.test(w));
const isBare = (kinds) => [...kinds].every((k) => k === 'b');
const isBareIn = (set, word, kinds) => set.has(word) && isBare(kinds);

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
  try { start = fs.realpathSync(cwd); } catch { /* keep cwd */ }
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
  for (const s of segments) {
    s.kept = dropRedirections(s.t.map((_, i) => i), s.quoting);
    s.lead = 0;
    while (s.lead < s.kept.length && isLeadAssignment(s.quoting.raw[s.kept[s.lead]], s.quoting.spanKinds[s.kept[s.lead]])) s.lead += 1;
    const first = s.lead < s.kept.length ? s.kept[s.lead] : -1;
    const bareFirst = first !== -1 && isBare(s.quoting.spanKinds[first]);
    s.opensBody = bareFirst && BODY_OPENERS.has(s.quoting.raw[first]);
    s.startsCompound = bareFirst && (COMPOUND_STARTS.has(s.quoting.raw[first]) || s.quoting.raw[first].startsWith('for(('));
    s.looksArithmetic = first === -1 || (bareFirst && looksArithmetic(s.quoting.raw[first]));
  }
  // nextBody[k]: the index of the first segment after k that opens a body, or -1 when none does before
  // a segment that starts another compound command (one backward pass).
  const nextBody = new Array(segments.length).fill(-1);
  for (let k = segments.length - 2; k >= 0; k -= 1) {
    const next = segments[k + 1];
    nextBody[k] = next.opensBody ? k + 1 : (next.startsCompound ? -1 : nextBody[k + 1]);
  }
  let skipBefore = 0; // segments before this index are pieces of a `for((…))` header
  let piecesLeft = 0; // header pieces still to skip when its body showed no opener
  for (const [k, s] of segments.entries()) {
    if (k < skipBefore) continue;
    if (piecesLeft > 0 && !s.startsCompound && s.looksArithmetic) { piecesLeft -= 1; continue; }
    piecesLeft = 0;
    const { t, effCwd, quoting } = s;
    let { kept, lead } = s;
    while (lead < kept.length && isBareIn(OPENER_WORDS, quoting.raw[kept[lead]], quoting.spanKinds[kept[lead]])) lead += 1;
    kept = kept.slice(lead);
    if (kept.length === 0 || LEAD_DIRECTORY_WORDS.has(t[kept[0]])) continue;
    if (isBare(quoting.spanKinds[kept[0]]) && ARITHMETIC_RE.test(quoting.raw[kept[0]])) {
      if (quoting.raw[kept[0]].startsWith('for')) {
        if (nextBody[k] !== -1) skipBefore = nextBody[k];
        else piecesLeft = HEADER_PIECES;
      }
      continue;
    }
    if (isBareIn(HEADER_WORDS, quoting.raw[kept[0]], quoting.spanKinds[kept[0]])) continue;
    if (kept.every((i) => isBareIn(CLOSER_WORDS, quoting.raw[i], quoting.spanKinds[i]))) continue;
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
    if (words.length === 0) continue;
    const final = words.map(numbered);
    const folder = folderOf(effCwd, worktreeRoot, pathImpl);
    out.push({ name: displayName(folder, final), folder, words: final });
  }
  return out;
}

module.exports = { commandsOf, displayName, SEPARATOR, OUTSIDE, FILES, NUMBER };
