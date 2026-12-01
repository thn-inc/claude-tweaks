'use strict';
// Reads the replay set: the maintainer's folder of past items kept outside the repository. One subdirectory per
// item, named by its issue number, holding issue.md, base (a full commit id) and merged.diff. Files only: no git.
const fs = require('fs');
const path = require('path');

const ESC = { a: 7, b: 8, f: 12, v: 11, n: 10, t: 9, r: 13, '"': 34, '\\': 92 };

// The path a ---/+++ header names: git C-quotes a path with odd bytes ("b/sp\303\251c.js"); /dev/null names none.
function headerPath(raw) {
  let p = raw.replace(/\t.*$/, '');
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
  return /^[ab]\//.test(p) ? p.slice(2) : null;
}

// Every path a `--- a/…` or `+++ b/…` header names, sorted and unique.
function mergedFilesOf(diff) {
  const out = new Set();
  let inHeader = false; // between a `diff --git` line and that file's first hunk
  for (const line of String(diff).split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) { inHeader = true; continue; }
    if (line.startsWith('@@')) { inHeader = false; continue; }
    if (!inHeader) continue;
    const m =/^(?:---|\+\+\+) (.+)$/.exec(line);
    if (!m) continue;
    const p = headerPath(m[1]);
    if (p) out.add(p);
  }
  return [...out].sort();
}

const isNumber = (s) => /^\d+$/.test(s);
const byName = (a, b) => (isNumber(a) && isNumber(b) ? Number(a) - Number(b) : (a < b ? -1 : a > b ? 1 : 0));

function readItem(root, name) {
  if (!isNumber(name)) return { name, notRun: 'the folder name is not an issue number' };
  const dir = path.join(root, name);
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (_) { return null; } };
  const issue = read('issue.md');
  if (issue === null) return { name, notRun: 'issue.md is missing' };
  const baseText = read('base');
  if (baseText === null) return { name, notRun: 'base is missing' };
  const diff = read('merged.diff');
  if (diff === null) return { name, notRun: 'merged.diff is missing' };
  const base = baseText.trim();
  if (!/^[0-9a-f]{40}$/.test(base)) return { name, notRun: 'base does not hold one full commit id' };
  const first = issue.split(/\r?\n/)[0];
  const title = first.startsWith('# ') ? first.slice(2) : `replay item ${name}`;
  return { name, issue, title, base, mergedFiles: mergedFilesOf(diff) };
}

function readReplaySet(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { throw new Error('the replay set cannot be read'); }
  const names = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort(byName);
  return { items: names.map((n) => readItem(dir, n)) };
}

module.exports = { readReplaySet, mergedFilesOf };
