'use strict';

// Blocker check — compares a design order's blockers-table rows (parts.js
// parseBlockers: {part, other, kind, blocks, why, needs}; `part` is the later
// row, `other` the earlier) with drafted units ({name, risk, body, keyFiles}).
// Pure: no fs.
//
// - A path ending in "/" is ignored everywhere. "Shared" = same path in both
//   parts. "Names a file" = the full path or base name appears in the text, token-bounded.
// - Rows match units by the unordered name pair; a row with an undrafted part is
//   listed in `unmatched` and not counted. A unit with no key files (directories and empty paths dropped) is listed in
//   `noKeyFiles`; its rows raise no file-based flag.
// - collide: Blocks no, and a shared file Needs does not name, or one part
//   creates or modifies a path the other creates.
// - maybe-code: interface, Blocks yes, later part modifies what the earlier creates.
// - maybe-loose: code, later body/key files name no file the earlier lists.
// - no-overlap: overlap, parts share no key file.
// - high-risk-beside: Blocks no and either part is high risk, always.

const FLAGS = ['collide', 'maybe-code', 'maybe-loose', 'no-overlap', 'high-risk-beside'];

const isDir = (p) => p.endsWith('/');
const entries = (u) => (u.keyFiles || []).filter((f) => f.path && !isDir(f.path));
const base = (p) => p.split('/').pop();
const PATH_CHAR = 'A-Za-z0-9._/-';
const PATH_CHAR_NO_DOT = 'A-Za-z0-9_/-'; // a "." ends a name unless a path character follows it
const bounded = (text, s) => new RegExp(`(^|[^${PATH_CHAR}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![${PATH_CHAR_NO_DOT}]|\\.[${PATH_CHAR}])`).test(text);
const names = (text, path) => bounded(text, path) || bounded(text, base(path));
const byPath = (u) => new Map(entries(u).map((f) => [f.path, f.change]));

function shared(a, b) {
  const bm = byPath(b);
  return entries(a).map((f) => f.path).filter((p) => bm.has(p));
}

function carries(rows, a, b) {
  return rows.some((r) => (r.part === a && r.other === b) || (r.part === b && r.other === a));
}

function uncarriedPairs(units, rows) {
  const out = [];
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const files = shared(units[i], units[j]).sort();
      if (files.length && !carries(rows, units[i].name, units[j].name)) {
        out.push({ a: units[i].name, b: units[j].name, files });
      }
    }
  }
  return out;
}

function rowFlags(row, later, earlier) {
  const out = [];
  const add = (flag, evidence) => out.push({
    part: row.part, other: row.other, kind: row.kind, blocks: row.blocks, flag, evidence,
  });
  const noFiles = !entries(later).length || !entries(earlier).length;
  if (!noFiles) {
    const sh = shared(later, earlier);
    const lm = byPath(later);
    const em = byPath(earlier);
    if (row.blocks === 'no') {
      const unnamed = sh.filter((p) => !names(row.needs || '', p));
      const clash = sh.filter((p) => lm.get(p) === 'new' || em.get(p) === 'new');
      if (unnamed.length || clash.length) {
        const parts = [];
        if (unnamed.length) parts.push(`shared but not named in Needs: ${unnamed.join(', ')}`);
        if (clash.length) parts.push(`one part changes what the other creates: ${clash.join(', ')}`);
        add('collide', parts.join('; '));
      }
    }
    if (row.kind === 'interface' && row.blocks === 'yes') {
      const hit = [...lm].filter(([p, c]) => c === 'modify' && em.get(p) === 'new').map(([p]) => p);
      if (hit.length) add('maybe-code', `${row.part} changes what ${row.other} creates: ${hit.join(', ')}`);
    }
    if (row.kind === 'code') {
      const text = `${later.body || ''}\n${(later.keyFiles || []).map((f) => f.path).join('\n')}`;
      if (!entries(earlier).some((f) => names(text, f.path))) {
        add('maybe-loose', `${row.part} names no file ${row.other} lists`);
      }
    }
    if (row.kind === 'overlap' && !sh.length) {
      add('no-overlap', `${row.part} and ${row.other} share no key file`);
    }
  }
  if (row.blocks === 'no' && (later.risk === 'high' || earlier.risk === 'high')) {
    const hi = [later, earlier].filter((u) => u.risk === 'high').map((u) => u.name);
    add('high-risk-beside', `Blocks: no beside high risk: ${hi.join(', ')}`);
  }
  return out;
}

function checkBlockers({ rows, units }) {
  const byName = new Map(units.map((u) => [u.name, u]));
  const noKeyFiles = units.filter((u) => !entries(u).length).map((u) => u.name);
  const flags = [];
  const unmatched = [];
  let checked = 0;
  let flagged = 0;
  for (const row of rows) {
    const later = byName.get(row.part);
    const earlier = byName.get(row.other);
    if (!later || !earlier) {
      unmatched.push({ part: row.part, other: row.other });
      continue;
    }
    checked++;
    const f = rowFlags(row, later, earlier);
    if (f.length) flagged++;
    flags.push(...f);
  }
  return { checked, flagged, flags, noKeyFiles, unmatched, uncarried: uncarriedPairs(units, rows) };
}

module.exports = { FLAGS, checkBlockers, uncarriedPairs };
