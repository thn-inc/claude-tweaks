'use strict';
// The failing tests of a long test output (#6582): a collector fed chunk by chunk that keeps every failure block within a
// bound, and a composer that puts the failures first, then the totals lines, then the tail.
//
// Every line is matched after a leading GitHub Actions timestamp is stripped; a kept block holds the stripped lines, cut
// back by the indent of its first line. Two formats are read:
// - node's spec reporter: a `✖ <name> (<n>ms)` line (any other `✖` line, such as a linter's summary, is no head) and the
//   lines after it indented deeper (whitespace-only lines inside count when a deeper line follows). A head carrying a
//   `# TODO` or `# SKIP` directive is not a failure: it and its deeper lines are dropped. It is a block when a `test at <file>:<line>:<col>` line is just before it or it has at
//   least one deeper line; so node 24's bare inline `✖` line and the `✖ failing tests:` heading are not blocks. A block
//   whose only deeper line is `N subtest(s) failed` (quoted or not; a parent of failed subtests) is dropped.
// - TAP: a `not ok <n>` line (any indent) and the lines after it indented deeper (its YAML), possibly none. A block whose
//   YAML holds `failureType: 'subtestsFailed'` (a parent of failed subtests) is dropped. A `not ok` line carrying a
//   `# TODO` or `# SKIP` directive is not a failure and opens no block.
// A block's file is its `test at` file or its TAP `location:` file without `:<line>:<col>`, else `(file not named)`.
// A block the collector cuts to fit ends in a `[this block is cut]` line of its own; read back right after a block (a
// composed text collected again), that line stays the block's last line.
//
// Dedup key: the sha1 of a block's lines without its `test at` line, a trailing ` (<number>ms)` removed from its first
// line. A repeat is skipped, except that a repeat with a `test at` line upgrades a first copy without one: a kept copy is
// replaced in place (or moved to `more` when the longer text no longer fits), an overflowed one has its
// `(file not named)` name replaced. At most 10,000 hashes are held; past that a block is counted without dedup.
//
// The collector also reads a composed text's own lines, so composing twice loses nothing (worker-material.js's `cutTail`
// re-composes a `failing-output` that `runTestCommand` already composed): `[N more failed, in: a, b]` adds
// N to `more` and its names (a name holding ", " or starting with `"` is written as a JSON string); the
// `[failing tests: …]` line is skipped, and so is `[the last T of M …]` with the T characters of tail after it (failures
// already counted above it) — only after a `[failing tests: …]` line in the same input, only when T <= M, and at most
// 4 * limit characters. A `(file not named)` name read back stays named: the blocks behind it were never seen here.
//
// Bounds: kept blocks total at most `limit` characters (text and file); a block found after that is counted in `more`
// and its file named in `moreFiles` (unique, the first 20, each at most 200 characters). Each stream keeps its own
// partial last line between feeds; a partial line past its room keeps its head and drops the rest of that line up to its
// newline. `heldSize()` — kept blocks, the open block, partial lines, totals and names — never
// exceeds 2 * limit + 8000: the open block and the partial lines are cut to the room left.
//
// Composed (lines joined by "\n", at most `limit` characters):
//   [failing tests: {kept} failure block(s) from the whole output, each once]
//   {kept blocks, joined by a blank line}
//   [{more} more failed, in: {files joined by ", "}]       only when more > 0
//   {totals lines}
//   [the last {t} of {total} characters of the output]     omitted, with its tail, when fewer than 200 characters are left
//   {the last t characters of the tail}
// Blocks are taken in order while they fit; the rest go to `more`. When even the first does not fit it is kept cut to
// the room left, its last line `[this block is cut]`. No block and no `more` composes to null.
const crypto = require('node:crypto');

const STAMP = /^\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z /;
const SPEC_HEAD = /^\s*✖ /;
const TAP_HEAD = /^\s*not ok \d+(?:\s|$)/;
const TAP_DIRECTIVE = /\s#\s*(TODO|SKIP)\b/i;
const TEST_AT = /^\s*test at (.+):\d+:\d+\s*$/;
const LOCATION = /^\s*location: '(.+):\d+:\d+'\s*$/;
const SUBTESTS_FAILED = /^\s*failureType: 'subtestsFailed'\s*$/;
const TOTALS = /^(?:ℹ|#) (?:tests|pass|fail) \d{1,15}$/;
const MORE_LINE = /^\[(\d{1,15}) more failed, in: (.*)\]$/;
const HEADER_LINE = /^\[failing tests: \d+ failure block\(s\) from the whole output, each once\]$/;
const TAIL_LINE = /^\[the last (\d{1,15}) of (\d{1,15}) characters of the output\]$/;
const SUBTESTS_LINE = /^'?\d+ subtests? failed'?$/;
const MS = / \(\d+(?:\.\d+)?ms\)$/;

const NO_FILE = '(file not named)';
const CUT_MARK = '[this block is cut]';
const MAX_SEEN = 10000;
const MAX_NAMES = 20;
const MAX_NAME = 200;
const MAX_TOTALS = 30;
const MAX_TEST_AT = 1000;
// What the bound leaves for the kept blocks, the open block and the partial lines together, after the small parts
// (a held `test at` line and its file, 30 totals lines, 20 names): 2 * limit + 8000 - 6400.
const SMALL_PARTS = 6400;

const indentOf = (line) => line.length - line.trimStart().length;
const isHigh = (code) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff;
// The first n characters of a text, a trailing lone high surrogate dropped.
function headOf(text, n) {
  if (n <= 0) return '';
  if (text.length <= n) return text;
  return isHigh(text.charCodeAt(n - 1)) ? text.slice(0, n - 1) : text.slice(0, n);
}
// A node test line is `✖ <name> (<n>ms)`, a `# TODO`/`# SKIP` directive after it: 'head', 'directive', or null for any
// other `✖` line (the `✖ failing tests:` heading, a linter's summary).
function specHeadKind(line) {
  if (!SPEC_HEAD.test(line)) return null;
  const directive = TAP_DIRECTIVE.exec(line);
  if (!MS.test((directive ? line.slice(0, directive.index) : line).trimEnd())) return null;
  return directive ? 'directive' : 'head';
}
const nameOf = (file) => (file.length > MAX_NAME ? file.slice(-MAX_NAME) : file);
// A block's text without its closing cut line.
const withoutCutMark = (text) => (text.endsWith(`\n${CUT_MARK}`) ? text.slice(0, -CUT_MARK.length - 1) : text);

// A more line's names: joined by ", ", a name holding ", " or starting with `"` written as a JSON string.
const writeName = (name) => (name.includes(', ') || name.startsWith('"') ? JSON.stringify(name) : name);
function readNames(list) {
  const names = [];
  let i = 0;
  while (i < list.length) {
    if (list[i] === '"') {
      const m = /^"(?:[^"\\]|\\.)*"/.exec(list.slice(i));
      if (m) {
        try {
          names.push(JSON.parse(m[0]));
          i += m[0].length + 2; // the name and the ", " after it
          continue;
        } catch { /* not a JSON string: read it plainly */ }
      }
    }
    const end = list.indexOf(', ', i);
    const name = end === -1 ? list.slice(i) : list.slice(i, end);
    if (name !== '') names.push(name);
    i = end === -1 ? list.length : end + 2;
  }
  return names;
}

function createFailureCollector({ limit } = {}) {
  if (!Number.isInteger(limit) || limit <= 0) throw new TypeError('createFailureCollector needs a positive integer limit');
  const big = 2 * limit + 8000 - SMALL_PARTS;
  const s = {
    blocks: [], // { text, file, key, size }
    kept: 0, // the sum of the kept blocks' sizes
    unnamedMax: 0, // the largest kept block with no file (valid unless unnamedDirty)
    unnamedDirty: false, // such a block was removed: the max is recomputed on next use
    more: 0,
    moreFiles: [],
    unnamedMore: 0, // overflowed blocks with no file, behind the one `(file not named)` name
    unnamedRead: false, // a `(file not named)` name read from a composed more line: it stays
    totals: [],
    seen: new Map(), // key -> { kept, hasFile }
    open: null,
    testAt: null, // { line, file }: the line just before, when it was a `test at` line
    sawHeader: false, // a composed `[failing tests: …]` line was read: a tail line after it may skip its tail
    skip: 0, // characters of a composed text's tail still to skip
    carries: new Map(), // stream -> { text, cut }: the partial last line, and whether its rest is being dropped
    carried: 0, // the carries' total length
  };

  const openSize = (st) => (st.open ? st.open.text.length + st.open.pending.length + (st.open.file ? st.open.file.length : 0) : 0);

  // The largest kept block with no file, which an open block could replace; kept up to date where blocks come and go.
  function noteAdded(st, b) {
    if (b.file === NO_FILE && b.size > st.unnamedMax) st.unnamedMax = b.size;
  }
  function noteRemoved(st, b) {
    if (b.file === NO_FILE && b.size >= st.unnamedMax) st.unnamedDirty = true;
  }
  function unnamedMax(st) {
    if (st.unnamedDirty) {
      st.unnamedMax = 0;
      for (const b of st.blocks) noteAdded(st, b);
      st.unnamedDirty = false;
    }
    return st.unnamedMax;
  }
  function addName(st, name) {
    if (!st.moreFiles.includes(name) && st.moreFiles.length < MAX_NAMES) st.moreFiles.push(name);
  }
  function overflow(st, file) {
    st.more += 1;
    if (file === NO_FILE) st.unnamedMore += 1;
    addName(st, file);
  }

  // Room for the open block's text: the limit less the kept blocks, plus the largest kept block it could replace, and
  // never past what the bound leaves beside the partial lines.
  function openRoom(st, o) {
    return Math.max(0, Math.min(o.room, big - st.kept - st.carried) - (o.file ? o.file.length : 0));
  }
  function appendText(st, o, piece) {
    const room = openRoom(st, o) - o.text.length - o.pending.length;
    if (piece.length > room) {
      o.text += headOf(piece, room);
      o.cut = true;
    } else o.text += piece;
  }

  function openBlock(st, line, kind, testAt) {
    const indent = indentOf(line);
    const head = line.slice(indent);
    const hash = crypto.createHash('sha1');
    hash.update(head.trimEnd().replace(MS, '') + '\n');
    const o = {
      kind,
      indent,
      testAt,
      file: testAt ? testAt.file : null,
      text: '',
      pending: '',
      pendingHash: null,
      hash,
      body: 0,
      subtestsOnly: false, // a spec block whose one deeper line so far is `N subtest(s) failed`
      dropped: false,
      cut: false,
      room: limit - st.kept + unnamedMax(st),
    };
    st.open = o;
    appendText(st, o, testAt ? `${testAt.line}\n${head}` : head);
  }

  function bodyLine(st, o, line) {
    const ded = line.slice(Math.min(o.indent, indentOf(line)));
    if (line.trim() === '') {
      if (!o.pendingHash) o.pendingHash = o.hash.copy();
      o.pendingHash.update(ded + '\n');
      const room = openRoom(st, o) - o.text.length - o.pending.length;
      const piece = '\n' + ded;
      o.pending += piece.length > room ? headOf(piece, room) : piece;
      return;
    }
    if (o.pendingHash) {
      o.hash = o.pendingHash;
      o.pendingHash = null;
      const pending = o.pending;
      o.pending = '';
      appendText(st, o, pending);
    }
    o.subtestsOnly = o.kind === 'spec' && o.body === 0 && SUBTESTS_LINE.test(line.trim());
    o.body += 1;
    o.hash.update(ded + '\n');
    if (o.kind === 'tap') {
      if (SUBTESTS_FAILED.test(line)) o.dropped = true;
      if (!o.file) {
        const m = LOCATION.exec(line);
        if (m) o.file = nameOf(m[1]);
      }
    }
    appendText(st, o, '\n' + ded);
  }

  function closeOpen(st) {
    const o = st.open;
    st.open = null;
    if (!o || o.dropped || o.subtestsOnly) return;
    if (o.kind === 'spec' && !o.testAt && o.body === 0) return;
    const key = o.hash.digest('hex');
    const hasFile = o.file !== null;
    const file = hasFile ? o.file : NO_FILE;
    const fresh = { text: o.text, file, key, size: o.text.length + file.length };
    const entry = st.seen.get(key);
    if (entry) {
      if (entry.hasFile || !hasFile) return;
      entry.hasFile = true;
      if (!entry.kept) {
        st.unnamedMore = Math.max(0, st.unnamedMore - 1);
        if (st.unnamedMore === 0 && !st.unnamedRead) st.moreFiles = st.moreFiles.filter((n) => n !== NO_FILE);
        addName(st, file);
        return;
      }
      const i = st.blocks.findIndex((b) => b.key === key);
      const old = st.blocks[i];
      noteRemoved(st, old);
      if (!o.cut && st.kept - old.size + fresh.size <= limit) {
        st.blocks[i] = fresh;
        st.kept += fresh.size - old.size;
        noteAdded(st, fresh);
      } else if (st.blocks.length === 1) {
        st.blocks[0] = cutToLimit(fresh, o.cut);
        st.kept = st.blocks[0].size;
        noteAdded(st, st.blocks[0]);
      } else {
        st.blocks.splice(i, 1);
        st.kept -= old.size;
        entry.kept = false;
        overflow(st, file);
      }
      return;
    }
    let kept = false;
    if (!o.cut && st.kept + fresh.size <= limit) {
      st.blocks.push(fresh);
      st.kept += fresh.size;
      noteAdded(st, fresh);
      kept = true;
    } else if (st.blocks.length === 0) {
      st.blocks.push(cutToLimit(fresh, o.cut));
      st.kept = st.blocks[0].size;
      noteAdded(st, st.blocks[0]);
      kept = true;
    } else overflow(st, file);
    if (st.seen.size < MAX_SEEN) st.seen.set(key, { kept, hasFile });
  }

  // A block kept although it was cut (`wasCut`) or is over the limit: its head within the limit, then a cut line.
  function cutToLimit(b, wasCut) {
    if (!wasCut && b.size <= limit) return b;
    const text = `${headOf(withoutCutMark(b.text), limit - b.file.length - CUT_MARK.length - 1)}\n${CUT_MARK}`;
    return { ...b, text, size: text.length + b.file.length };
  }

  function onLine(st, raw) {
    if (st.skip > 0) {
      st.skip -= raw.length + 1;
      return;
    }
    const line = (raw.endsWith('\r') ? raw.slice(0, -1) : raw).replace(STAMP, '');
    const o = st.open;
    if (o) {
      if (line.trim() === '' || indentOf(line) > o.indent) {
        bodyLine(st, o, line);
        return;
      }
      if (line.trim() === CUT_MARK) {
        // A composed text's cut block read back: it stays marked cut.
        appendText(st, o, `\n${CUT_MARK}`);
        closeOpen(st);
        return;
      }
      closeOpen(st);
    }
    const testAt = st.testAt;
    st.testAt = null;
    const lead = line.trimStart();
    if (lead === '') return;
    const first = lead[0];
    if (first === '[') {
      const end = line.trimEnd();
      const more = MORE_LINE.exec(end);
      if (more) {
        st.more += Number(more[1]);
        for (const n of readNames(more[2])) {
          if (n === NO_FILE) st.unnamedRead = true;
          addName(st, nameOf(n));
        }
        return;
      }
      if (HEADER_LINE.test(end)) {
        st.sawHeader = true;
        return;
      }
      const tail = TAIL_LINE.exec(end);
      if (tail) {
        const t = Number(tail[1]);
        if (st.sawHeader && t <= Number(tail[2])) st.skip = Math.min(t, 4 * limit);
        return;
      }
    }
    if (first === 'ℹ' || first === '#') {
      const end = line.trimEnd();
      if (TOTALS.test(end)) {
        st.totals.push(end);
        if (st.totals.length > MAX_TOTALS) st.totals.shift();
        return;
      }
    }
    if (first === 't' && lead.startsWith('test at ')) {
      const m = TEST_AT.exec(line);
      if (m) {
        st.testAt = { line: headOf(lead.trimEnd(), MAX_TEST_AT), file: nameOf(m[1]) };
        return;
      }
    }
    const spec = first === '✖' ? specHeadKind(line) : null;
    if (spec) {
      openBlock(st, line, 'spec', testAt);
      // A todo or skipped test is not a failure: its block takes its body lines and is dropped with them.
      if (spec === 'directive') st.open.dropped = true;
    } else if (first === 'n' && TAP_HEAD.test(line) && !TAP_DIRECTIVE.test(line)) openBlock(st, line, 'tap', null);
  }

  function feed(chunk, stream = 'out') {
    const text = String(chunk);
    if (text === '') return;
    const held = s.carries.get(stream);
    let carry = held ? held.text : '';
    let cut = held ? held.cut : false;
    s.carried -= carry.length;
    s.carries.delete(stream);
    let start = 0;
    let nl;
    while ((nl = text.indexOf('\n', start)) !== -1) {
      onLine(s, cut ? carry : carry + text.slice(start, nl));
      carry = '';
      cut = false;
      start = nl + 1;
    }
    if (!cut) carry += text.slice(start);
    const room = Math.max(0, Math.min(limit, big - s.kept - openSize(s) - s.carried));
    if (carry.length > room) {
      carry = headOf(carry, room);
      cut = true;
    }
    if (carry !== '' || cut) {
      s.carries.set(stream, { text: carry, cut });
      s.carried += carry.length;
    }
  }

  // The collected failures as if the input ended here: each partial line read as a last line and the open block closed.
  // The collector itself is left as it was, so feeding can go on.
  function result() {
    const t = {
      ...s,
      blocks: s.blocks.slice(),
      moreFiles: s.moreFiles.slice(),
      totals: s.totals.slice(),
      seen: new Map([...s.seen].map(([k, v]) => [k, { ...v }])),
      open: s.open && { ...s.open, hash: s.open.hash.copy(), pendingHash: s.open.pendingHash && s.open.pendingHash.copy() },
      carries: new Map(),
      carried: 0,
    };
    for (const carry of s.carries.values()) if (carry.text !== '') onLine(t, carry.text);
    closeOpen(t);
    return {
      blocks: t.blocks.map(({ text, file }) => ({ text, file })),
      more: t.more,
      moreFiles: t.moreFiles,
      totals: t.totals,
    };
  }

  function heldSize() {
    let n = s.kept + openSize(s) + s.carried;
    if (s.testAt) n += s.testAt.line.length + s.testAt.file.length;
    for (const line of s.totals) n += line.length;
    for (const name of s.moreFiles) n += name.length;
    return n;
  }

  return { feed, result, heldSize };
}

const headerLine = (kept) => `[failing tests: ${kept} failure block(s) from the whole output, each once]`;
const moreLineOf = (count, names) => `[${count} more failed, in: ${names.map(writeName).join(', ')}]`;
const tailLine = (t, total) => `[the last ${t} of ${total} characters of the output]`;

function composeFailingOutput(collected, { tail = '', total, limit }) {
  const blocks = (collected && collected.blocks) || [];
  const more = (collected && collected.more) || 0;
  if (blocks.length === 0 && more === 0) return null;
  const moreFiles = (collected && collected.moreFiles) || [];
  const totals = (collected && collected.totals) || [];
  const totalsSize = totals.reduce((n, l) => n + l.length + 1, 0);
  const tailText = String(tail);
  const whole = total === undefined ? tailText.length : total;

  // Blocks in order while they fit in what the header, the totals and `reserve` leave.
  function choose(reserve) {
    let room = limit - headerLine(blocks.length).length - totalsSize - reserve;
    const kept = [];
    let i = 0;
    for (; i < blocks.length; i++) {
      const cost = blocks[i].text.length + (kept.length ? 2 : 1);
      if (cost > room) break;
      kept.push(blocks[i].text);
      room -= cost;
    }
    if (kept.length === 0 && blocks.length > 0 && room - 1 > CUT_MARK.length + 1) {
      kept.push(`${headOf(withoutCutMark(blocks[0].text), room - 1 - CUT_MARK.length - 1)}\n${CUT_MARK}`);
      i = 1;
    }
    return { kept, over: blocks.slice(i) };
  }

  let pick = more === 0 ? choose(0) : null;
  if (!pick || pick.over.length > 0) {
    // An upper bound on the more line: every block over, and the 20 longest names it could carry.
    const candidates = [...new Set([...moreFiles, ...blocks.map((b) => b.file)])].sort((a, b) => b.length - a.length);
    pick = choose(moreLineOf(more + blocks.length, candidates.slice(0, MAX_NAMES)).length + 1);
  }
  const lines = [headerLine(pick.kept.length)];
  if (pick.kept.length) lines.push(pick.kept.join('\n\n'));
  const moreCount = more + pick.over.length;
  if (moreCount > 0) {
    const names = [...new Set([...moreFiles, ...pick.over.map((b) => b.file)])].slice(0, MAX_NAMES);
    lines.push(moreLineOf(moreCount, names));
  }
  lines.push(...totals);
  let text = lines.join('\n');

  const left = limit - text.length;
  if (left >= 200 && tailText.length > 0) {
    const t = Math.min(tailText.length, left - 2 - tailLine(tailText.length, whole).length);
    let end = t > 0 ? tailText.slice(-t) : '';
    if (end && isLow(end.charCodeAt(0))) end = end.slice(1);
    if (end) text += `\n${tailLine(end.length, whole)}\n${end}`;
  }
  return text.length > limit ? headOf(text, limit) : text;
}

function leadWithFailures(text, limit) {
  const whole = String(text);
  const collector = createFailureCollector({ limit });
  collector.feed(whole);
  return composeFailingOutput(collector.result(), { tail: whole.slice(-limit), total: whole.length, limit });
}

// Whether a line is one the engine wrote itself when it cut an output (the header, the more-failed line and the tail line above),
// never a line of the output: what a reader quoting the output must not count.
const isBannerLine = (line) => { const l = String(line).trim(); return HEADER_LINE.test(l) || MORE_LINE.test(l) || TAIL_LINE.test(l); };

// Every failure block of one output, each whole: a kept block counts its file name too, so twice the output holds them all.
function blocksOf(output) {
  const collector = createFailureCollector({ limit: Math.max(2 * output.length, 1) });
  collector.feed(output);
  return collector.result().blocks;
}

module.exports = { createFailureCollector, blocksOf, composeFailingOutput, leadWithFailures, isBannerLine, MAX_NAME };
