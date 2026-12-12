'use strict';
// Reads the replay set: the maintainer's folder of past items kept outside the repository. One subdirectory per
// item, named by its issue number, holding issue.md, base (a full commit id) and merged.diff. Files only: no git.
const fs = require('fs');
const path = require('path');

const ESC = { a: 7, b: 8, f: 12, v: 11, n: 10, t: 9, r: 13, '"': 34, '\\': 92 };

// A path as git writes it: C-quoted when it holds odd bytes ("b/sp\303\251c.js"), else as it is.
function unquote(raw) {
  let p = raw;
  if (p.length >= 2 && p.startsWith('"') && p.endsWith('"')) {
    const bytes = [];
    const body = p.slice(1, -1);
    for (let i = 0; i < body.length; i += 1) {
      const c = body[i];
      if (c !== '\\') { bytes.push(...Buffer.from(c, 'utf8')); continue; }
      const oct = /^[0-7]{3}/.exec(body.slice(i + 1));
      if (oct) { bytes.push(parseInt(oct[0], 8)); i += 3; } else { i += 1; bytes.push(ESC[body[i]] === undefined ? body.charCodeAt(i) : ESC[body[i]]); }
    }
    p = Buffer.from(bytes).toString('utf8');
  }
  return p;
}

// The path a ---/+++ header names, its a/ or b/ dropped; /dev/null names none.
const prefixed = (p) => (/^[ab]\//.test(p) ? p.slice(2) : null);

// The two a/ b/ paths of a `diff --git` line's remainder. An unquoted pair with spaces is ambiguous: take the
// equal-halves split, else the first ` b/` (a rename's own from/to lines name the paths exactly).
function gitLinePaths(rest) {
  const tokens = [];
  let s = rest;
  while (s.length > 0 && tokens.length < 2) {
    if (s.startsWith('"')) {
      let i = 1;
      while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1;
      tokens.push(s.slice(0, i + 1));
      s = s.slice(i + 2);
    } else {
      const mid = (rest.length - 1) / 2;
      const equal = tokens.length === 0 && s === rest && Number.isInteger(mid) && rest[mid] === ' '
        && rest.slice(2, mid) === rest.slice(mid + 3);
      let cut = -1;
      if (equal) cut = mid;
      else if (tokens.length === 0) cut = s.indexOf(' b/');
      tokens.push(cut >= 0 ? s.slice(0, cut) : s);
      s = cut >= 0 ? s.slice(cut + 1) : '';
    }
  }
  return tokens.map((t) => prefixed(unquote(t)));
}

// Every path a file's header block names, sorted and unique: both sides of its `diff --git` line, its
// ---/+++ lines, and its rename/copy from/to lines (a pure rename, copy, binary or mode-only change has no ---/+++).
function mergedFilesOf(diff) {
  const out = new Set();
  let inHeader = false; // between a `diff --git` line and that file's first hunk
  for (const line of String(diff).split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      inHeader = true;
      for (const p of gitLinePaths(line.slice('diff --git '.length))) if (p) out.add(p);
      continue;
    }
    if (line.startsWith('@@')) { inHeader = false; continue; }
    if (!inHeader) continue;
    const m = /^(?:---|\+\+\+) (.+)$/.exec(line);
    if (m) {
      const p = prefixed(unquote(m[1].replace(/\t.*$/, '')));
      if (p) out.add(p);
      continue;
    }
    const r = /^(?:rename|copy) (?:from|to) (.+)$/.exec(line);
    if (r) out.add(unquote(r[1]));
  }
  return [...out].sort();
}

const isNumber = (s) => /^\d+$/.test(s);
function byName(a, b) {
  if (isNumber(a) && isNumber(b)) return Number(a) - Number(b);
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function readItem(root, name) {
  if (!isNumber(name)) return { name, notRun: 'the folder name is not an issue number' };
  const dir = path.join(root, name);
  // A file that is not there is missing; one that is there but cannot be read says so, with the error's code.
  const read = (f) => {
    try {
      return { text: fs.readFileSync(path.join(dir, f), 'utf8') };
    } catch (err) {
      if (err && err.code === 'ENOENT') return { why: `${f} is missing`, missing: true };
      return { why: `${f} cannot be read (${(err && (err.code || err.name)) || typeof err})` };
    }
  };
  // size is optional: absent is small. It is read first so a later not-run still carries it.
  let size = 'small';
  const sizeRead = read('size');
  if (sizeRead.text !== undefined) {
    const word = sizeRead.text.trim();
    if (word !== 'small' && word !== 'medium') return { name, notRun: 'size holds neither small nor medium' };
    size = word;
  } else if (!sizeRead.missing) return { name, notRun: sizeRead.why };
  const issueRead = read('issue.md');
  if (issueRead.why) return { name, size, notRun: issueRead.why };
  const issue = issueRead.text;
  if (issue.trim() === '') return { name, size, notRun: 'issue.md is empty' };
  const baseRead = read('base');
  if (baseRead.why) return { name, size, notRun: baseRead.why };
  const baseText = baseRead.text;
  const diffRead = read('merged.diff');
  if (diffRead.why) return { name, size, notRun: diffRead.why };
  const diff = diffRead.text;
  const base = baseText.trim();
  if (!/^[0-9a-f]{40}$/.test(base)) return { name, size, notRun: 'base does not hold one full commit id' };
  const mergedFiles = mergedFilesOf(diff);
  if (mergedFiles.length === 0) return { name, size, notRun: 'merged.diff names no file' };
  const first = issue.split(/\r?\n/)[0];
  const title = first.startsWith('# ') ? first.slice(2) : `replay item ${name}`;
  return { name, size, issue, title, base, mergedFiles, diff };
}

function readReplaySet(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { throw new Error('the replay set cannot be read'); }
  // statSync follows a symlink; a dangling link or a link to a non-directory is ignored like a plain file.
  const isDir = (e) => { try { return fs.statSync(path.join(dir, e.name)).isDirectory(); } catch (_) { return false; } };
  // A hidden entry (a .git folder when the set is kept under git) is not an item.
  const names = entries.filter((e) => !e.name.startsWith('.')).filter(isDir).map((e) => e.name).sort(byName);
  return { items: names.map((n) => readItem(dir, n)) };
}

module.exports = { readReplaySet, mergedFilesOf, unquote, prefixed, gitLinePaths };
