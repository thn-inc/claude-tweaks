// bin/lib/wrap-up/ledger-delete.js — what `hooks.js delete-ledger` decides about a ledger's rows and
// its own cleanup-item-2 trace (#5637). A ledger with a row still open must not ride the PR to the
// integration branch, so the verb moves it into the run directory instead of deleting it; every
// call leaves exactly one `Cleanup item 2` line in that run's decisions.md.
'use strict';

const ITEM2_STEP = 'Cleanup item 2';

// Rows that keep a ledger alive: open, deferred with nothing staged or recorded, or a status the
// ledger format does not know. A text without the table counts 0. pack.js is heavy, so it loads here.
// `excludeRecords` is the run's own record numbers, as wrap-up's own ledger probe passes them, so a row that
// names only the run's own record counts the same here. It is required: a caller that left it out once counted a
// deferral to the run's own record as carried by a record and dropped it unsaved (#5637's review).
function blockingRows(text, { excludeRecords } = {}) {
  if (!Array.isArray(excludeRecords)) throw new TypeError('blockingRows: excludeRecords (the run\'s own record numbers, [] for none) is required');
  const { parseLedger } = require('./pack');
  const p = parseLedger(String(text), { excludeRecords });
  return p.open + p.deferredUnstaged + p.unrecognized;
}

// True when decisions.md already holds a line whose step begins `Cleanup item 2` (the AUTO line, or
// the older SKIP line whose step is `Cleanup item 2 delete-ledger (skipped)`).
function hasItem2Line(decisionsText) {
  const { parseEntry } = require('../log-decision/append');
  return String(decisionsText || '').split('\n').some((line) => {
    const e = parseEntry(line);
    return e !== null && e.location.startsWith(ITEM2_STEP) && !/\d/.test(e.location.charAt(ITEM2_STEP.length));
  });
}

module.exports = { blockingRows, hasItem2Line, ITEM2_STEP };
