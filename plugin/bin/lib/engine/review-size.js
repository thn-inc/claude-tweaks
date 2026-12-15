'use strict';
// The medium route's Review read, sized by code (#7024). Pure.
// sizeReviewRead sizes the diff beside the brief, card, plan and open findings through sizeVisit (the one place that
// divides by charsPerToken); splitDiff, cutPieces and cutDiff keep whole files of the diff, in order, while they fit. What a
// review note becomes, and the other decisions about notes, are review-notes.js's.
const { tokensFor } = require('./shapes');
const { sizeVisit } = require('./visit-size');
const { newSidePath } = require('./findings');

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

// The path a piece names, read from its header lines before the first hunk.
function pathOfPiece(piece) {
  const lines = piece.split(/\r?\n/);
  let minus = null;
  for (const line of lines.slice(1)) {
    if (line.startsWith('@@')) break;
    // the new side's path, the file as the change leaves it (a quoted path unquoted by newSidePath)
    const plus = /^\+\+\+ (.+)$/.exec(line);
    if (plus) {
      const p = newSidePath(plus[1]);
      if (p !== null) return p;
      continue;
    }
    // a deleted file's new side is /dev/null: its old side names it, read as a b/ path (an opening quote kept)
    const old = /^--- (.+)$/.exec(line);
    if (old) minus = newSidePath(old[1].replace(/^("?)a\//, '$1b/'));
  }
  if (minus !== null) return minus;
  // no ---/+++ lines (a binary file, a mode-only change, an empty new file): the b/ path of the "diff --git" line, found from the
  // end when that path is quoted, so a quoted path with " b/" in it is not split there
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

module.exports = { sizeReviewRead, splitDiff, cutPieces, cutDiff };
