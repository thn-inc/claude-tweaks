'use strict';
// Size a visit before it starts (#7014). Pure: reads no file, spawns nothing, calls no network.
// A visit is one worker step's brief plus the parts sent with it; the size is in tokens, each part rounded up on its own,
// and it fits when it is no more than the share of the step's context the route's limits let a visit be sent.
// Every later sizing (plan visit, task visit, split visit, review read, the door's "too large to plan") calls this.
// fitKeyFiles chooses which key files a visit sends whole and which it lists by path and size (#7195); keyFileLines words that list.
const { routeSteps, knownSteps, tokensFor } = require('./shapes');
const { fencedLineMask } = require('../markdown-blocks');

function routeLimits(proc, route) {
  const block = proc && Object.prototype.hasOwnProperty.call(proc.limits || {}, route) ? proc.limits[route] : undefined;
  if (block === undefined || block === null) throw new Error(`the ${route} route has no limits block`);
  return block;
}

function sizeVisit({ proc, route, step, parts }) {
  if (!knownSteps(proc).has(step)) throw new Error(`sizeVisit: unknown step ${step}`);
  const steps = routeSteps(proc, route);
  const limits = routeLimits(proc, route);
  if (!steps.has(step)) throw new Error(`sizeVisit: ${step} is not a step of the ${route} route`);
  const { context } = steps.get(step);
  if (context === undefined) throw new Error(`sizeVisit: ${step} is a code step (no context)`);
  if (!Array.isArray(parts)) throw new Error('sizeVisit: parts must be an array');
  const byPart = parts.map((part, i) => {
    const { kind, chars } = part || {};
    if (typeof kind !== 'string' || kind === '') throw new Error(`sizeVisit: part ${i} has no kind`);
    if (!Number.isInteger(chars) || chars < 0) {
      throw new Error(`sizeVisit: part ${i} (${kind}) chars must be a non-negative integer, got ${JSON.stringify(chars)}`);
    }
    return { kind, tokens: tokensFor(chars, proc.fit.charsPerToken) };
  });
  const tokens = byPart.reduce((sum, p) => sum + p.tokens, 0);
  const may = Math.floor(context * limits.sendShare);
  return { tokens, byPart, holds: context, may, fits: tokens <= may };
}

// A key file listed instead of sent: one line, its path and its size in characters (null: the working copy does not hold it).
function keyFileLines(files) {
  return files
    .map((f) => `- ${f.path}: ${f.chars === null ? 'not in the working copy' : `${f.chars} ${f.chars === 1 ? 'character' : 'characters'}`}`)
    .join('\n');
}

function bySizeThenPath(a, b) {
  if (a.chars !== b.chars) return a.chars - b.chars;
  if (a.path < b.path) return -1;
  return a.path > b.path ? 1 : 0;
}

// Which key files a visit sends whole (#7195). Every file whole when that fits; otherwise smallest first (path order on ties) go
// whole while the visit still fits and the rest are listed. `files` holds only files the working copy has; `piecesOf(whole, listed)`
// returns the caller's key-file parts for a choice. -> { whole, listed, size } with whole and listed in `files`' order.
function fitKeyFiles({ proc, route, step, parts, files, piecesOf }) {
  files.forEach((f, i) => {
    if (!f || typeof f.path !== 'string' || f.path === '' || !Number.isInteger(f.chars) || f.chars < 0) {
      throw new Error(`fitKeyFiles: file ${i} needs a path and a non-negative integer chars, got ${JSON.stringify(f)}`);
    }
  });
  const sizeOf = (whole, listed) => sizeVisit({ proc, route, step, parts: [...parts, ...piecesOf(whole, listed)] });
  const all = sizeOf(files, []);
  if (all.fits) return { whole: files.slice(), listed: [], size: all };
  const order = files.slice().sort(bySizeThenPath);
  const chosen = new Set();
  for (const f of order) {
    const trial = new Set(chosen).add(f);
    const whole = files.filter((x) => trial.has(x));
    if (!sizeOf(whole, files.filter((x) => !trial.has(x))).fits) break;
    chosen.add(f);
  }
  const whole = files.filter((x) => chosen.has(x));
  const listed = files.filter((x) => !chosen.has(x));
  return { whole, listed, size: sizeOf(whole, listed) };
}

// A key file larger than limits.keyFileWhole goes to a visit as its size and a line-numbered outline (#7198), never its text.
const OUTLINE_LINE_MAX = 120;
const JS_DECLARATION = /^((async\s+)?function[\s*]|class\s|(const|let|var)\s|module\.exports|(test|describe)\()/;

// (path, text) -> ['L{n}: {line}', ...]: Markdown headings outside fences, or a JS file's column-0 declarations; other files give [].
function keyFileOutline(path, text) {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  const lines = text.split('\n');
  let keep;
  if (ext === 'md' || ext === 'markdown') {
    const fenced = fencedLineMask(lines);
    keep = (line, i) => !fenced[i] && /^#{1,6} /.test(line);
  } else if (['js', 'cjs', 'mjs', 'ts'].includes(ext)) {
    keep = (line) => JS_DECLARATION.test(line);
  } else {
    return [];
  }
  const out = [];
  lines.forEach((line, i) => {
    if (keep(line, i)) out.push(`L${i + 1}: ${line.trimEnd().slice(0, OUTLINE_LINE_MAX)}`);
  });
  return out;
}

const outlineHeader = (chars, lines) => `${chars} characters, ${lines} lines; an outline, not the text:`;
const moreLine = (k) => `... and ${k} more outline lines`;

// { limits, path, text } -> { outlined, body }: the text whole at or under limits.keyFileWhole, else a header and as much of the
// outline as limits.keyFileOutline allows (the "... and k more" line counts toward it).
function keyFileEntry({ limits, path, text }) {
  if (text.length <= limits.keyFileWhole) return { outlined: false, body: text };
  const header = outlineHeader(text.length, text.split('\n').length);
  const lines = keyFileOutline(path, text);
  const cap = limits.keyFileOutline;
  // the outline part is the "\n" after the header and every line after it, newlines included
  const prefix = [0];
  for (const line of lines) prefix.push(prefix[prefix.length - 1] + 1 + line.length);
  let kept = lines.length;
  for (; kept > 0; kept -= 1) {
    const more = kept < lines.length ? 1 + moreLine(lines.length - kept).length : 0;
    if (prefix[kept] + more <= cap) break;
  }
  const shown = lines.slice(0, kept);
  // with nothing kept, the "more" line is left out too when even it would pass the cap
  if (kept < lines.length && (kept > 0 || 1 + moreLine(lines.length).length <= cap)) shown.push(moreLine(lines.length - kept));
  return { outlined: true, body: `${header}\n${shown.join('\n')}` };
}

// { limits, path, chars } -> an upper bound on the whole key-file part a visit sends for that file (heading and separators in the +40).
function keyFileBound({ limits, path, chars }) {
  const body = chars <= limits.keyFileWhole ? chars : outlineHeader(chars, chars + 1).length + 1 + limits.keyFileOutline;
  return body + path.length + 40;
}

module.exports = { routeLimits, sizeVisit, keyFileLines, fitKeyFiles, keyFileOutline, keyFileEntry, keyFileBound };
