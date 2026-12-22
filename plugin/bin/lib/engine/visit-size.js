'use strict';
// Size a visit before it starts (#7014). Pure: reads no file, spawns nothing, calls no network.
// A visit is one worker step's brief plus the parts sent with it; the size is in tokens, each part rounded up on its own,
// and it fits when it is no more than the step's own `send` (#7222) or, without one, the share of the step's context
// the route's limits let a visit be sent.
// Every later sizing (plan visit, task visit, split visit, review read, the door's "too large to plan") calls this.
// keyFileLines words the split visit's list of key files by path and size; keyFileOutline, keyFileEntry and keyFileBound send and bound a large key file as an outline (#7198).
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
  const { context, send } = steps.get(step);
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
  const may = send ?? Math.floor(context * limits.sendShare);
  return { tokens, byPart, holds: context, may, fits: tokens <= may };
}

// A key file listed instead of sent: one line, its path and its size in characters (null: the working copy does not hold it).
function keyFileLines(files) {
  return files
    .map((f) => `- ${f.path}: ${f.chars === null ? 'not in the working copy' : `${f.chars} ${f.chars === 1 ? 'character' : 'characters'}`}`)
    .join('\n');
}

// A key file larger than limits.keyFileWhole goes to a visit as its size and a line-numbered outline (#7198), never its text.
// Each outline line is cut to OUTLINE_LINE_MAX characters. It is a format constant, not a limit a process tunes: limits.keyFileOutline
// caps the whole outline, and the cut keeps one long line (a minified declaration, a heading run-on) from spending that cap alone.
const OUTLINE_LINE_MAX = 120;
// The most a visit adds around one key file's body besides its path: plan.js's first file opens '\n\n## Key files\n#### {path}\n'
// (21 characters), a later one '\n\n#### {path}\n' (8), task.js's '### key-file {path}\n' (14). The rest is room for a heading change;
// door.test.js holds the door's size to at least what planVisit sends.
const KEY_FILE_FRAMING = 40;
// The plan visit's two headings around the body and its done-when lines: plan.js sends them and door.js sizes them, without requiring
// plan.js (its require chain spawns).
const PLAN_HEADINGS = Object.freeze({ item: '\n\n## The item\n', doneWhen: '\n\n## Done-when lines\n' });
const JS_DECLARATION = /^(export\s+(default\s+)?)?((async\s+)?function[\s*]|class\s|(const|let|var)\s|module\.exports|(test|describe)\()/;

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
const NO_OUTLINE = '(no outline lines found)';
// lines as wc -l and Read count them: a final newline ends the last line, it does not start another
const lineCount = (text) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

// { limits, path, text } -> { outlined, body }: the text whole at or under limits.keyFileWhole, else a header and as much of the
// outline as limits.keyFileOutline allows (the "... and k more" line counts toward it).
function keyFileEntry({ limits, path, text }) {
  if (text.length <= limits.keyFileWhole) return { outlined: false, body: text };
  const header = outlineHeader(text.length, lineCount(text));
  const lines = keyFileOutline(path, text);
  const cap = limits.keyFileOutline;
  if (lines.length === 0) {
    // the marker counts toward the cap like the "more" line and is left out when it does not fit
    return { outlined: true, body: `${header}\n${1 + NO_OUTLINE.length <= cap ? NO_OUTLINE : ''}` };
  }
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

// { limits, path, chars } -> an upper bound on the whole key-file part a visit sends for that file. chars + 1 stands in for the line
// count, so the header's digits are never fewer than keyFileEntry's. The door passes GitHub's size, in bytes, while keyFileEntry decides
// on characters, so a file over keyFileWhole here can still go whole: it is then at most keyFileWhole characters, which the bound covers
// whatever keyFileWhole and keyFileOutline are set to.
function keyFileBound({ limits, path, chars }) {
  const outlined = outlineHeader(chars, chars + 1).length + 1 + limits.keyFileOutline;
  const body = chars <= limits.keyFileWhole ? chars : Math.max(limits.keyFileWhole, outlined);
  return body + path.length + KEY_FILE_FRAMING;
}

module.exports = { routeLimits, sizeVisit, keyFileLines, keyFileOutline, keyFileEntry, keyFileBound, PLAN_HEADINGS };
