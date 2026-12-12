'use strict';
// Builds the replay set's medium items (#7007). Maintainer-side: tools/ does not ship.
// Removal condition: once "New door reasons behind the setting line" has merged, pathRowsOf is replaced by the door's own
// function in the next change to this tool; sets already written stay frozen.
const path = require('node:path');
const { PROTECTED_NAMES } = require('../../plugin/bin/lib/engine/sandbox');
const { matchesAny } = require('../../plugin/bin/lib/engine/paths');
const { scoredFiles } = require('./stamp');

const CHECKOUT = path.resolve(__dirname, '..', '..');
const ROW_WORDS = Object.freeze({ screen: 'a screen path', protected: 'a path no worker may write', scored: 'a scored file' });

// A name of PROTECTED_NAMES equal to p, or a leading, inner or trailing run of whole segments of it.
function protectedAt(p) {
  const segs = String(p).split('/').filter(Boolean);
  return PROTECTED_NAMES.some((name) => {
    const n = name.split('/');
    for (let i = 0; i + n.length <= segs.length; i += 1) {
      if (n.every((s, k) => segs[i + k] === s)) return true;
    }
    return false;
  });
}

// The scored set is read from disk once, on first use.
let scoredSet = null;
const scoredOnce = () => (scoredSet = scoredSet || new Set(scoredFiles(CHECKOUT)));

// The first failing row in the order screen, protected, scored, files in the order given; null when none fails.
function pathRowsOf({ files, card }) {
  const scored = scoredOnce();
  const screens = (card && card.screens) || [];
  for (const row of ['screen', 'protected', 'scored']) {
    for (const f of files) {
      if (row === 'screen' ? matchesAny(f, screens) : row === 'protected' ? protectedAt(f) : scored.has(f)) return { row, path: f };
    }
  }
  return null;
}

const testsTouched = (files) => files.filter((f) => f.startsWith('tests/') && f.endsWith('.test.js'));

module.exports = { pathRowsOf, protectedAt, testsTouched, ROW_WORDS };
