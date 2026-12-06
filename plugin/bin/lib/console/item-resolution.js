// bin/lib/console/item-resolution.js — the one sanctioned post-execution rewrite
// of a single console.json item (#4170). An `unattended` console resolves a
// Queue-writes item to `apply` before the write runs; when that write then
// fails, the stored `apply` is a lie that hides the item from console-residue.
// This rewrites it to `keep-staged` (an unresolved resolution the residue
// reader already surfaces), recording what it replaced and when. A Reference-repairs
// `approve` whose staged diff no longer applies at Phase 4 goes to `pending` the same way (#4636);
// that rewrite is refused for an `approve` item in any other section. A pending `design-decision-*` item goes to
// `dismissed` (#6749, "no record needed") — only that id prefix, only reason `no-record-needed`; console-residue's
// unresolved set does not hold `dismissed`, so the item stops being residue.
//
// Consumed by bin/console-resolve.js's `--set-item` shape. Run-dir anchoring is
// the caller's job (resolveTarget). The read-modify-write runs under
// withLock(<dir>/.console.lock) — the same lock bin/console-residue.js's ack
// takes — and lands via writeFileAtomic. Only this CLI's own auto-resolve shape
// (`mode: 'auto-resolve'`) is ever rewritten; a PR-rendered console is refused.
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../atomic-write');
const { withLock } = require('../file-lock');

const CONSOLE_LOCK = '.console.lock';
// target resolution -> the stored resolutions it may replace.
const REWRITE_FROM = Object.freeze({ 'keep-staged': Object.freeze(['apply']), pending: Object.freeze(['approve']) });
// `carried` (#4620, control mode): a failed execution or a can't-tell filing whose create failed (`filed`)
// moves to the acceptance packet instead of back to residue. Its own table, not a REWRITE_FROM key, so the
// original table stays byte-equal for the suites that pin it; REWRITE_TARGETS is every rewritable resolution.
const CARRIED_RESOLUTION = 'carried';
const CARRY_REWRITE_FROM = Object.freeze(['apply', 'approve', 'filed']);
// `dismissed` (#6749): a human settles a pending design-decision item as "no record needed". Scoped by id prefix, not
// section (a design-decision-* row sits in a section other rewrites also use), so it is its own pair beside
// REWRITE_ONLY_IN; REWRITE_FROM stays byte-equal for the suites that pin it. The reason is fixed: only DISMISS_REASON.
const DISMISSED_RESOLUTION = 'dismissed';
const DISMISS_REWRITE_FROM = Object.freeze(['pending']);
const DISMISS_ID_PREFIX = 'design-decision-';
const DISMISS_REASON = 'no-record-needed';
const REWRITE_TARGETS = Object.freeze([...Object.keys(REWRITE_FROM), CARRIED_RESOLUTION, DISMISSED_RESOLUTION]);
// target resolution -> the one console section whose items it may replace (absent: any section).
const REWRITE_ONLY_IN = Object.freeze({ pending: 'Reference repairs' });

// { consolePath, id, resolution, reason, at } ->
//   { status: 'rewrote', from, item } | { status: 'unchanged', item } | { status: 'refused', why }
// Throws when the write fails.
function rewriteItemResolution({ consolePath, id, resolution, reason, at }) {
  return withLock(path.join(path.dirname(consolePath), CONSOLE_LOCK), () => {
    let raw;
    try { raw = fs.readFileSync(consolePath, 'utf8'); } catch { return { status: 'refused', why: 'no console.json' }; }
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return { status: 'refused', why: 'console.json does not parse as JSON' }; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'refused', why: 'console.json is not a JSON object' };
    if (parsed.mode !== 'auto-resolve') return { status: 'refused', why: 'console.json is not an auto-resolved console (mode is not auto-resolve)' };
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const matches = items.filter((i) => i && i.id === id);
    if (matches.length === 0) return { status: 'refused', why: `console.json holds no item ${id}` };
    if (matches.length > 1) return { status: 'refused', why: `console.json holds ${matches.length} items with id ${id}` };
    const item = matches[0];
    // The dismissed guards run before the unchanged short-circuit: an already-dismissed item must not turn a refused call into a success.
    if (resolution === DISMISSED_RESOLUTION) {
      if (!id.startsWith(DISMISS_ID_PREFIX)) return { status: 'refused', why: `item ${id} is not a ${DISMISS_ID_PREFIX}* item, not rewritable to ${resolution} (only a ${DISMISS_ID_PREFIX}* item)` };
      if (reason !== DISMISS_REASON) return { status: 'refused', why: `a dismissed rewrite takes only reason ${DISMISS_REASON}` };
    }
    if (item.resolution === resolution) return { status: 'unchanged', item };
    let allowed = REWRITE_FROM[resolution] || [];
    if (resolution === CARRIED_RESOLUTION) allowed = CARRY_REWRITE_FROM;
    else if (resolution === DISMISSED_RESOLUTION) allowed = DISMISS_REWRITE_FROM;
    if (!allowed.includes(item.resolution)) return { status: 'refused', why: `item ${id} is ${item.resolution}, not rewritable to ${resolution} (only ${allowed.join('/') || 'nothing'} → ${resolution})` };
    const onlyIn = REWRITE_ONLY_IN[resolution];
    if (onlyIn && item.section !== onlyIn) return { status: 'refused', why: `item ${id} is in section ${item.section}, not rewritable to ${resolution} (only a ${onlyIn} item)` };
    const from = item.resolution;
    const rewritten = { ...item, resolution, reason, rewrittenFrom: from, rewrittenAt: at };
    const { residueAcknowledgedAt, ...rest } = parsed;
    writeFileAtomic(consolePath, `${JSON.stringify({ ...rest, items: items.map((i) => (i === item ? rewritten : i)) }, null, 2)}\n`);
    return { status: 'rewrote', from, item: rewritten };
  });
}

module.exports = { CONSOLE_LOCK, REWRITE_FROM, CARRY_REWRITE_FROM, REWRITE_TARGETS, REWRITE_ONLY_IN, DISMISSED_RESOLUTION, DISMISS_REWRITE_FROM, DISMISS_ID_PREFIX, DISMISS_REASON, rewriteItemResolution };
