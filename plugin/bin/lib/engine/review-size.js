'use strict';
// The medium route's Review read, sized by code (#7024). Pure but for the default file-existence check of noteTask and the
// CHECKPOINT_INVALID throw of noteFinding (a note that is not a finding of findings.json).
// sizeReviewRead sizes the diff beside the brief, card, plan and open findings through sizeVisit (the one place that
// divides by charsPerToken); splitDiff, cutPieces and cutDiff keep whole files of the diff, in order, while they fit; noteTask
// turns a review note into a plan task so the task loop builds it; noteOf finds the note whose task a task number is, and
// noteFinding is that note as its task's `finding` material.
const fs = require('node:fs');
const path = require('node:path');
const { isRepoRelative, PLAN_TITLE_MAX, tokensFor } = require('./shapes');
const { sizeVisit } = require('./visit-size');
const findings = require('./findings');
const checkpoint = require('./checkpoint');
const { newSidePath } = findings;

const ROUTE = 'medium';
const STEP = 'review.read';

function sizeReviewRead({ proc, diff, fixed }) {
  const diffChars = typeof diff === 'number' ? diff : String(diff).length;
  const size = (chars) => sizeVisit({ proc, route: ROUTE, step: STEP, parts: [...fixed, { kind: 'diff', chars }] });
  const whole = size(diffChars);
  return {
    diff: tokensFor(diffChars, proc.fit.charsPerToken),
    total: whole.tokens,
    may: whole.may,
    verdict: whole.fits ? 'whole' : 'cut',
    room: (chars) => size(chars).fits,
  };
}

// One piece per "diff --git " header, in order; the pieces concatenate back to the text exactly.
function splitDiff(text) {
  const s = String(text);
  const starts = [];
  const header = /^diff --git /gm;
  for (let m = header.exec(s); m !== null; m = header.exec(s)) starts.push(m.index);
  if (starts.length === 0) return s === '' ? [] : [{ path: null, text: s }];
  // text before the first header belongs to the first piece, so nothing is lost
  starts[0] = 0;
  return starts.map((from, i) => {
    const piece = s.slice(from, i + 1 < starts.length ? starts[i + 1] : s.length);
    return { path: pathOfPiece(piece), text: piece };
  });
}

function pathOfPiece(piece) {
  const lines = piece.split(/\r?\n/);
  let minus = null;
  for (const line of lines.slice(1)) {
    if (line.startsWith('@@')) break;
    const plus = /^\+\+\+ (.+)$/.exec(line);
    if (plus) {
      const p = newSidePath(plus[1]);
      if (p !== null) return p;
      continue;
    }
    const old = /^--- (.+)$/.exec(line);
    if (old) minus = newSidePath(old[1].replace(/^("?)a\//, '$1b/'));
  }
  if (minus !== null) return minus;
  const rest = lines[0].slice('diff --git '.length);
  const at = rest.endsWith('"') ? rest.lastIndexOf(' "b/') : rest.indexOf(' b/');
  return at < 0 ? null : newSidePath(rest.slice(at + 1));
}

// A piece whose path could not be read is named by its header text, so `left` never holds a null.
function labelOf(piece) {
  if (piece.path !== null && piece.path !== undefined) return piece.path;
  const header = /^diff --git (.*)$/m.exec(piece.text);
  const label = (header ? header[1] : piece.text.split(/\r?\n/)[0]).trim();
  return label === '' ? '(unnamed)' : label;
}

function cutPieces(pieces, room) {
  let kept = '';
  const left = [];
  let cutting = false;
  for (const piece of pieces) {
    if (!cutting && room(kept.length + piece.text.length)) { kept += piece.text; continue; }
    cutting = true;
    left.push(labelOf(piece));
  }
  return { kept, left };
}

const cutDiff = (diff, room) => cutPieces(splitDiff(diff), room);

const SPAN = /`([^`\n]+)`/g;
const bare = (s) => s.trim().replace(/:\d+(?:[-:]\d+)*$/, '');

function noteTask(finding, plan, { workDir, built = [], fileExists } = {}) {
  const exists = fileExists || ((rel) => {
    try { return fs.statSync(path.join(workDir, rel)).isFile(); } catch { return false; }
  });
  const text = String(finding.text || '').trim();
  const candidates = [finding.where, ...[...text.matchAll(SPAN)].map((m) => m[1])]
    .filter((c) => typeof c === 'string' && c.trim() !== '').map(bare);
  const files = [];
  for (const rel of candidates) {
    if (isRepoRelative(rel) && !files.includes(rel) && exists(rel)) files.push(rel);
  }
  const tasks = plan.tasks;
  const sentence = /^[\s\S]*?\.(?=\s|$)/.exec(text);
  const title = (sentence ? sentence[0] : text).trim().slice(0, PLAN_TITLE_MAX);
  return {
    n: tasks.reduce((max, t) => Math.max(max, t.n), 0) + 1,
    title,
    files: files.length > 0 ? files : (tasks.length > 0 ? [...tasks[tasks.length - 1].files] : []),
    doneWhen: [],
    tests: [],
    after: [...built].sort((a, b) => a - b),
    needs: [],
  };
}

// The review note (reviewFix.notes) whose task task n is, or one a split made of it (n to last); undefined when n is no note's.
const noteOf = (reviewFix, n) => ((reviewFix && reviewFix.notes) || []).find((x) => n >= x.n && n <= (x.last || x.n));

// A review note as its task's `finding` material: findingMaterial's entry for that one finding of `doc`.
function noteFinding(doc, id) {
  const one = findings.findingMaterial({ findings: ((doc && doc.findings) || []).filter((f) => f.id === id) });
  if (one.length !== 1) throw checkpoint.named('CHECKPOINT_INVALID', `review note ${id} is not an open finding of findings.json`);
  return one;
}

module.exports = { sizeReviewRead, splitDiff, cutPieces, cutDiff, noteTask, noteOf, noteFinding };
