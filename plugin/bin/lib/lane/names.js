'use strict';
// Lane command names (#6855): one name per command of a Bash call, the stored key of the lane's
// weights table. A change to these rules is a change to the table's contract (made by
// expand-contract): every learned row stays under its old name. commandsOf runs in the hook before
// every Bash call, so it starts no process and requires only fs, path and the shell walker. A call
// holding a bare substitution or an arithmetic for header is one command named from its whole text;
// a heredoc body is never a command.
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

// An arithmetic command word, `((…))`, alone or after an opener: it runs no program, so no command.
const ARITHMETIC_RE = /^\(\(/;
// A bare `for((` word, or a bare `for` before a bare `((` word: the C-style loop header. The
// walker cuts such a header at `;`, `&&`, `||` and `|`, drops its `))` and strips a `{` body
// opener, so its pieces cannot be told from commands; a call holding one is named whole, as a call
// holding a bare substitution is (folder = cwd's, words = the call's text split on blanks, digit runs
// replaced, no path replaced).
function holdsArithmeticFor({ raw, spanKinds }) {
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i].startsWith('for((') && spanKinds[i].startsWith('bbbbb')) return true;
    if (raw[i] === 'for' && spanKinds[i] === 'bbb' && i + 1 < raw.length && raw[i + 1].startsWith('((') && spanKinds[i + 1].startsWith('bb')) return true;
  }
  return false;
}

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
  // repositoryOf's worktreeRoot is a real path, so a cwd reached through a symlink would otherwise
  // place every command <outside>; a cwd that cannot be resolved (gone, unreadable) is kept as given.
  let start = cwd;
  try { start = fs.realpathSync(cwd); } catch { /* keep cwd */ }
  const segments = [];
  let whole = false;
  // A heredoc body's segment (the fifth argument) is text the owning command reads, never a command.
  forEachShellSegment(callText, start, (t, effCwd, quoting, again, body) => {
    if (whole) return;
    // An unquoted heredoc expands a substitution in its body when the call runs, so a body holding
    // one names the whole call, as a substitution anywhere else does; any other body text is skipped.
    if (body) { if (hasBareSubstitution(quoting)) whole = true; return; }
    if (hasBareSubstitution(quoting) || holdsArithmeticFor(quoting)) { whole = true; return; }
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
    // Compound-keyword stripping, beyond the spec's five naming steps (a build deviation recorded in
    // docs/plans/2026-12-08-lane-command-names-and-weights-table-ledger.md): without it, loop and if
    // keywords were named as commands (`do npm test`, `done`). Names are the weights table's stored
    // keys, so changing any rule here changes that contract.
    while (lead < kept.length && isBareIn(OPENER_WORDS, quoting.raw[kept[lead]], quoting.spanKinds[kept[lead]])) lead += 1;
    kept = kept.slice(lead);
    if (kept.length === 0 || LEAD_DIRECTORY_WORDS.has(t[kept[0]])) continue;
    if (isBare(quoting.spanKinds[kept[0]]) && ARITHMETIC_RE.test(quoting.raw[kept[0]])) continue;
    if (isBareIn(HEADER_WORDS, quoting.raw[kept[0]], quoting.spanKinds[kept[0]])) continue;
    if (kept.every((i) => isBareIn(CLOSER_WORDS, quoting.raw[i], quoting.spanKinds[i]))) continue;
    const isPathPiece = (w, first) => !first && !w.startsWith('-') && (w.includes('/') || w.includes('.'))
      && effCwd !== null && exists(pathImpl.resolve(effCwd, w));
    const words = [];
    for (const [n, i] of kept.entries()) {
      const w = t[i];
      // A word holding blanks is always split and judged piece by piece (#6855 Planning Decisions).
      let one;
      if (BLANKS_RE.test(w)) one = collapse(w.split(BLANKS_RE).filter(Boolean), (p) => isPathPiece(p, false)).join(' ');
      else one = isPathPiece(w, n === 0) ? FILES : w;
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

module.exports = { commandsOf, displayName, SEPARATOR, OUTSIDE, FILES, NUMBER, ASSIGNMENT_RE };
