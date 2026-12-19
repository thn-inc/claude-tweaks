'use strict';
// The engine's account of a visit's tries (#6384): what each end of a worker was, what the ends add up to, and the
// account a second try is handed. Pure: every verdict is a function of the checkpoint's `ends` and `restarts.silences`,
// so a run that was stopped between two writes reaches the same verdict again.
//
// An end is { outcome, reason, card, account?, question?, reading? }: the launcher's own words, and `card`, the card's
// status word (done, partial, gap, none, invalid, too-long), `account` the engine's account of a try that is to be
// continued (at most ACCOUNT_MAX characters), `question` and `reading` a gap card's, already one printable line each.
//   family 'ceiling'        a ceiling, or an ended worker with a partial card: the next try starts from the card
//   family 'no-valid-card'  a dead process, or an ended worker with no valid card: the next try starts fresh
//   family 'silence'        a worker stopped for printing nothing: uses a try like the rest, and the next starts fresh
//   family 'gap'            a card with a question for the maintainer: the item is held at once
const fs = require('node:fs');
const path = require('node:path');
const { collapse } = require('./files');
const { readsFromStream } = require('./build');

const ACCOUNT_MAX = 2000;
const MORE_ROOM = 40; // what the closing "... and N more" line needs

function familyOf(end) {
  if (end.card === 'gap') return 'gap';
  if (end.outcome === 'interrupted' && end.reason === 'silence') return 'silence';
  if (end.outcome === 'ceiling' || (end.outcome === 'ended' && end.card === 'partial')) return 'ceiling';
  return 'no-valid-card';
}

// The end a hold is decided by: the last that is not a silence, else the last (#7216: judge-try's partialSplitEnd reads the
// same end). -> undefined for no ends
function decidingEnd(ends) {
  return [...ends].reverse().find((e) => familyOf(e) !== 'silence') || ends[ends.length - 1];
}

// -> { kind: 'next', continued } | { kind: 'hold', reason } | { kind: 'gap', end } | { kind: 'fault' }
// `silences` is the checkpoint's count of silent ends in a row; two are a fault of the setup, whatever else the ends say.
function afterEnds({ ends, silences = 0, tries }) {
  if (silences >= 2) return { kind: 'fault' };
  const last = ends[ends.length - 1];
  if (!last) return { kind: 'next', continued: false };
  if (familyOf(last) === 'gap') return { kind: 'gap', end: last };
  if (ends.length >= tries) {
    const decisive = decidingEnd(ends);
    return { kind: 'hold', reason: familyOf(decisive) };
  }
  return { kind: 'next', continued: familyOf(last) === 'ceiling' };
}

// The engine's account of a try that is to be continued, from its stream: how it ended, the files it read with their
// sizes, in at most ACCOUNT_MAX characters (a list that does not fit is cut at a whole line and says how many were left).
function accountOf({ outputFile, workDir, outcome, reason, card, block }) {
  const turns = block && Number.isInteger(block.turns) ? block.turns : 0;
  const how = outcome === 'ceiling' ? `reached its ${collapse(reason, 20)} ceiling` : `ended with a ${collapse(card, 20)} card`;
  const head = `The earlier try ${how} after ${turns} turns. Files it read, with their sizes in bytes:`;
  let reads = [];
  try { reads = [...readsFromStream(outputFile, { workDir }).reads].sort(); } catch { reads = []; }
  const lines = reads.map((rel) => {
    let size = '';
    try { size = ` (${fs.statSync(path.join(workDir, rel)).size})`; } catch { size = ''; }
    return `- ${collapse(rel, 200)}${size}`;
  });
  let text = head;
  let kept = 0;
  for (const line of lines) {
    if (`${text}\n${line}`.length > ACCOUNT_MAX - MORE_ROOM) break;
    text += `\n${line}`;
    kept++;
  }
  if (kept < lines.length) text += `\n... and ${lines.length - kept} more`;
  if (lines.length === 0) text += '\n(none)';
  return text.length > ACCOUNT_MAX ? `${text.slice(0, ACCOUNT_MAX - 3)}...` : text;
}

module.exports = { ACCOUNT_MAX, familyOf, decidingEnd, afterEnds, accountOf };
