// tests/bin-lib/design-decisions/index.test.js — the decisions-layer resolver (#6749): which files
// design-wrapper review's decisions layer reads (DESIGN.md, the sidecar, the scoped files whose covers:
// match the diff), and whether each is read whole or as excerpts under the Read tool's three limits.
// Fixture-only: every root is a scratchDir, never this repo's live files (IL-80).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');

const dd = require('../../../plugin/bin/lib/design-decisions');
const { RAIL_BYTES, READ_LINE_CAP, READ_LINE_CHAR_CAP } = require('../../../plugin/bin/lib/skill-audit/budgets');

const DECISIONS = 'docs/design/decisions';

// files: { rel: content | null } — null makes a directory.
function makeRoot(files, root = scratchDir('design-decisions-')) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    if (content === null) {
      fs.mkdirSync(abs, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  }
  return root;
}

function scoped(covers, body = 'Body.\n') {
  return `---\ncovers: ${covers}\n---\n# Decision\n\n${body}`;
}

// One line per entry of `lens`, each 'a' × length, every line ending in '\n'.
function linesOf(lens) {
  return lens.map((n) => 'a'.repeat(n)).join('\n') + '\n';
}

// The AC3.4 fixture: 2,000 lines, the first 2,000 characters long, padded so the
// file is exactly FULL_READ_MAX_BYTES.
function atBudgetLens() {
  const shortTotal = dd.FULL_READ_MAX_BYTES - READ_LINE_CAP - READ_LINE_CHAR_CAP; // minus the newlines and the long line
  const count = READ_LINE_CAP - 1;
  const base = Math.floor(shortTotal / count);
  const extra = shortTotal - base * count;
  return [READ_LINE_CHAR_CAP, ...Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0))];
}

function measured(text) {
  return dd.measure(text, Buffer.byteLength(text));
}

// ── Constants

test('constants: the full-read byte budget is the rail, and the candidate paths are exact', () => {
  assert.strictEqual(dd.FULL_READ_MAX_BYTES, RAIL_BYTES);
  assert.deepStrictEqual(dd.DESIGN_MD_CANDIDATES, ['DESIGN.md', 'docs/design/DESIGN.md', 'docs/DESIGN.md']);
  assert.strictEqual(dd.SIDECAR_REL, '.impeccable/design.json');
});

// ── resolveDecisionsLayer: which files

test('AC1.1: decisionsDir unset → exactly DESIGN.md and the sidecar, both full', () => {
  const design = '# Design\n\nSmall.\n';
  const sidecar = '{"colors":{}}\n';
  const root = makeRoot({ 'DESIGN.md': design, '.impeccable/design.json': sidecar });
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['src/a.svelte'], decisionsDir: null });
  assert.deepStrictEqual(layer.parts.map((p) => [p.role, p.rel, p.delivery]), [
    ['design', 'DESIGN.md', 'full'],
    ['sidecar', '.impeccable/design.json', 'full'],
  ]);
  assert.deepStrictEqual(layer.parts.map((p) => p.path), [path.join(root, 'DESIGN.md'), path.join(root, '.impeccable/design.json')]);
  assert.deepStrictEqual(layer.decisionsDir, { value: null, status: 'unset', scanned: 0 });
  assert.deepStrictEqual(layer.uncovered, []);
  assert.deepStrictEqual(layer.unreadable, []);
  assert.deepStrictEqual(layer.changedOutsideRoot, []);
  assert.deepStrictEqual(layer.totals, { files: 2, bytes: Buffer.byteLength(design) + Buffer.byteLength(sidecar) });
  assert.strictEqual('excerpt' in layer.parts[0], false);
});

test('DESIGN.md: the first candidate that exists wins; the next is never read', () => {
  const root = makeRoot({ 'docs/design/DESIGN.md': '# A\n', 'docs/DESIGN.md': '# B\n' });
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: [], decisionsDir: null });
  assert.deepStrictEqual(layer.parts.map((p) => p.rel), ['docs/design/DESIGN.md']);
});

test('AC2.1/AC2.2/AC2.3: one matched scoped file, one uncovered, nothing else', () => {
  const root = makeRoot({
    'DESIGN.md': '# Design\n',
    [`${DECISIONS}/checkout.md`]: scoped('["src/routes/checkout/**"]'),
    [`${DECISIONS}/loose.md`]: '---\ntitle: loose\n---\n# Loose\n\nNo covers.\n',
    [`${DECISIONS}/account.md`]: scoped('["src/routes/account/**"]'),
    [`${DECISIONS}/notes.txt`]: 'not markdown\n',
  });
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['src/routes/checkout/+page.svelte'], decisionsDir: DECISIONS });
  const scopedParts = layer.parts.filter((p) => p.role === 'scoped');
  assert.deepStrictEqual(scopedParts.map((p) => [p.rel, p.covers, p.matched]), [
    [`${DECISIONS}/checkout.md`, ['src/routes/checkout/**'], ['src/routes/checkout/+page.svelte']],
  ]);
  assert.deepStrictEqual(layer.uncovered, [{ rel: `${DECISIONS}/loose.md`, reason: 'no covers: key' }]);
  assert.deepStrictEqual(layer.decisionsDir, { value: DECISIONS, status: 'ok', scanned: 3 });
  assert.deepStrictEqual(layer.unreadable, []);
  assert.deepStrictEqual(layer.totals.files, 2);
});

// ── Delivery: full vs excerpts

test('AC3.1: a 300 KB DESIGN.md is excerpts with frontmatter, every matching section and the full outline', () => {
  const lines = ['---', 'name: shop', 'description: the shop design', '---'];
  const outline = [];
  const pad = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore';
  for (let s = 1; s <= 60; s += 1) {
    const start = lines.length + 1;
    lines.push(`## Pad ${s}`);
    for (let k = 0; k < 55; k += 1) lines.push(pad);
    outline.push({ level: 2, heading: `Pad ${s}`, start, end: lines.length });
  }
  const checkoutStart = lines.length + 1;
  lines.push('## Checkout', 'Applies to src/routes/checkout/+page.svelte only.', '');
  outline.push({ level: 2, heading: 'Checkout', start: checkoutStart, end: lines.length });
  const buttonsStart = lines.length + 1;
  lines.push('### Buttons', 'The checkout buttons are blue.');
  outline.push({ level: 3, heading: 'Buttons', start: buttonsStart, end: lines.length });
  const design = lines.join('\n') + '\n';
  assert.ok(Buffer.byteLength(design) > 300 * 1000, 'fixture is over 300 KB');

  const changed = ['src/routes/checkout/+page.svelte', 'src/lib/checkout.svelte'];
  const root = makeRoot({ 'DESIGN.md': design });
  const [part] = dd.resolveDecisionsLayer({ root, changedFiles: changed, decisionsDir: null }).parts;
  assert.strictEqual(part.delivery, 'excerpts');
  assert.deepStrictEqual(part.excerpt, {
    frontmatter: [1, 4],
    // Checkout's range runs through its Buttons subsection, which matches too and folds into it.
    sections: [{ heading: 'Checkout', start: checkoutStart, end: buttonsStart + 1, matchedBy: changed }],
    outline,
    longLines: [],
  });
});

test('AC3.2: one 30 000-character line in a small file is excerpts and lists that line', () => {
  const text = [
    '# Design', '', '## Checkout', 'For src/checkout.svelte.', '', 'Long:', 'x'.repeat(30000), '',
    '## Other', 'nothing',
  ].join('\n') + '\n';
  const root = makeRoot({ 'DESIGN.md': text });
  const [part] = dd.resolveDecisionsLayer({ root, changedFiles: ['src/checkout.svelte'], decisionsDir: null }).parts;
  // Under the byte and line budgets, so the long line alone decides the delivery.
  assert.ok(part.bytes <= dd.FULL_READ_MAX_BYTES && part.lines <= READ_LINE_CAP);
  assert.strictEqual(part.delivery, 'excerpts');
  assert.strictEqual(part.longestLine, 30000);
  assert.deepStrictEqual(part.excerpt.sections, [{ heading: 'Checkout', start: 3, end: 8, matchedBy: ['src/checkout.svelte'] }]);
  assert.deepStrictEqual(part.excerpt.longLines, [7]);
});

test('AC3.3: 2001 short lines under the byte budget are excerpts', () => {
  const text = linesOf(Array(READ_LINE_CAP + 1).fill(1));
  const root = makeRoot({ 'DESIGN.md': text });
  const [part] = dd.resolveDecisionsLayer({ root, changedFiles: [], decisionsDir: null }).parts;
  assert.deepStrictEqual([part.bytes, part.lines, part.longestLine, part.delivery], [4002, 2001, 1, 'excerpts']);
});

test('AC3.4/AC3.5: exactly the budget, 2000 lines and a 2000-character longest line is full', () => {
  const text = linesOf(atBudgetLens());
  assert.deepStrictEqual(measured(text), { bytes: dd.FULL_READ_MAX_BYTES, lines: 2000, longestLine: 2000, delivery: 'full' });
  const root = makeRoot({ 'DESIGN.md': text });
  const [part] = dd.resolveDecisionsLayer({ root, changedFiles: [], decisionsDir: null }).parts;
  assert.strictEqual(part.delivery, 'full');
  assert.strictEqual('excerpt' in part, false);
});

test('#6749: each budget condition alone flips full to excerpts', () => {
  const base = atBudgetLens();
  const oneByteOver = base.slice(); oneByteOver[1] += 1;
  const oneLineOver = base.slice(); oneLineOver[1] -= 2; oneLineOver.push(1);
  const oneCharOver = base.slice(); oneCharOver[0] += 1; oneCharOver[1] -= 1;
  assert.deepStrictEqual(measured(linesOf(oneByteOver)),
    { bytes: dd.FULL_READ_MAX_BYTES + 1, lines: 2000, longestLine: 2000, delivery: 'excerpts' });
  assert.deepStrictEqual(measured(linesOf(oneLineOver)),
    { bytes: dd.FULL_READ_MAX_BYTES, lines: 2001, longestLine: 2000, delivery: 'excerpts' });
  assert.deepStrictEqual(measured(linesOf(oneCharOver)),
    { bytes: dd.FULL_READ_MAX_BYTES, lines: 2000, longestLine: 2001, delivery: 'excerpts' });
});

test('measure: the empty text is 0 lines, a missing final newline still ends a line', () => {
  assert.deepStrictEqual(dd.measure('', 0), { bytes: 0, lines: 0, longestLine: 0, delivery: 'full' });
  assert.deepStrictEqual(dd.measure('ab\nc', 4), { bytes: 4, lines: 2, longestLine: 2, delivery: 'full' });
});

// ── Unreadable is never absent

test('AC4.1: an unreadable scoped file is reported apart from a file that matched nothing', () => {
  const a = dd.resolveDecisionsLayer({
    root: makeRoot({ 'DESIGN.md': '# D\n', [`${DECISIONS}/broken.md`]: null }),
    changedFiles: ['src/x.svelte'],
    decisionsDir: DECISIONS,
  });
  const b = dd.resolveDecisionsLayer({
    root: makeRoot({ 'DESIGN.md': '# D\n', [`${DECISIONS}/broken.md`]: scoped('["nowhere/**"]') }),
    changedFiles: ['src/x.svelte'],
    decisionsDir: DECISIONS,
  });
  assert.strictEqual(a.unreadable.length, 1);
  assert.deepStrictEqual([a.unreadable[0].role, a.unreadable[0].rel], ['scoped', `${DECISIONS}/broken.md`]);
  assert.match(a.unreadable[0].reason, /^EISDIR: /);
  assert.deepStrictEqual(b.unreadable, []);
  assert.deepStrictEqual(b.uncovered, []);
  assert.notDeepStrictEqual(a.unreadable, b.unreadable);
  assert.deepStrictEqual(a.parts.map((p) => ({ ...p, path: null })), b.parts.map((p) => ({ ...p, path: null })));
  assert.deepStrictEqual([a.decisionsDir.scanned, b.decisionsDir.scanned], [1, 1]);
});

test('#6749: an unreadable DESIGN.md is unreadable, never absent', () => {
  const root = makeRoot({ 'DESIGN.md': '# D\n' });
  const fsImpl = {
    ...fs,
    readFileSync(p, ...rest) {
      if (path.basename(String(p)) === 'DESIGN.md') {
        throw Object.assign(new Error(`EACCES: permission denied, open '${p}'`), { code: 'EACCES' });
      }
      return fs.readFileSync(p, ...rest);
    },
  };
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: [], decisionsDir: null }, { fsImpl });
  assert.deepStrictEqual(layer.parts, []);
  assert.strictEqual(layer.unreadable.length, 1);
  assert.deepStrictEqual([layer.unreadable[0].role, layer.unreadable[0].rel, layer.unreadable[0].path],
    ['design', 'DESIGN.md', path.join(root, 'DESIGN.md')]);
  assert.match(layer.unreadable[0].reason, /^EACCES: permission denied, open /);
});

test('a scoped entry that is not a regular file (a FIFO) is unreadable, and is never opened', () => {
  const root = makeRoot({ [`${DECISIONS}/pipe.md`]: scoped('["**"]') });
  const isPipe = (p) => path.basename(String(p)) === 'pipe.md';
  const fsImpl = {
    ...fs,
    lstatSync(p, ...rest) {
      const st = fs.lstatSync(p, ...rest);
      if (!isPipe(p)) return st;
      return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { isFile: () => false, isFIFO: () => true });
    },
    readFileSync(p, ...rest) {
      if (isPipe(p)) throw new Error('opened a FIFO: this read would block');
      return fs.readFileSync(p, ...rest);
    },
  };
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['x'], decisionsDir: DECISIONS }, { fsImpl });
  assert.deepStrictEqual(layer.unreadable.map((u) => [u.role, u.rel, u.reason]),
    [['scoped', `${DECISIONS}/pipe.md`, 'NOT_A_FILE: entry type is other, not a regular file']]);
  assert.deepStrictEqual(layer.parts, []);
});

test('decisions dir: an unreadable directory listing is unreadable with its code', () => {
  const root = makeRoot({ [`${DECISIONS}/a.md`]: scoped('["**"]') });
  const fsImpl = {
    ...fs,
    readdirSync() { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); },
  };
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['x'], decisionsDir: DECISIONS }, { fsImpl });
  assert.strictEqual(layer.decisionsDir.status, 'unreadable');
  assert.strictEqual(layer.decisionsDir.reason, 'EACCES: permission denied');
  assert.strictEqual(layer.decisionsDir.scanned, 0);
});

test('an unreadable DESIGN.md is recorded and the lookup moves on to the next candidate', () => {
  const root = makeRoot({ 'DESIGN.md': '# Top\n', 'docs/DESIGN.md': '# Docs\n' });
  const fsImpl = {
    ...fs,
    readFileSync(p, ...rest) {
      // The read gets the resolved path (/private/var… on macOS), so match on its last two segments.
      if (path.basename(String(p)) === 'DESIGN.md' && path.basename(path.dirname(String(p))) !== 'docs') {
        throw Object.assign(new Error(`EACCES: permission denied, open '${p}'`), { code: 'EACCES' });
      }
      return fs.readFileSync(p, ...rest);
    },
  };
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: [], decisionsDir: null }, { fsImpl });
  assert.deepStrictEqual(layer.unreadable.map((u) => [u.role, u.rel]), [['design', 'DESIGN.md']]);
  assert.deepStrictEqual(layer.parts.map((p) => [p.role, p.rel]), [['design', 'docs/DESIGN.md']]);
});

// Real symlinks: a Windows checkout cannot make them without developer mode, so these run on POSIX only.
const NO_SYMLINKS = process.platform === 'win32' && 'symlinks need developer mode on Windows';

test('a dangling DESIGN.md symlink is unreadable, never absent', { skip: NO_SYMLINKS }, () => {
  const root = makeRoot({});
  fs.symlinkSync(path.join(root, 'gone.md'), path.join(root, 'DESIGN.md'));
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: [], decisionsDir: null });
  assert.deepStrictEqual(layer.parts, []);
  assert.deepStrictEqual(layer.unreadable, [{
    role: 'design', rel: 'DESIGN.md', path: path.join(root, 'DESIGN.md'), reason: 'DANGLING: symlink target does not resolve',
  }]);
});

test('a scoped file symlinked outside the root is unreadable and never read', { skip: NO_SYMLINKS }, () => {
  const parent = scratchDir('design-decisions-escape-');
  const outside = makeRoot({ 'secret.md': scoped('["**"]') }, path.join(parent, 'outside'));
  const root = makeRoot({ [`${DECISIONS}/.keep`]: '' }, path.join(parent, 'root'));
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, DECISIONS, 'secret.md'));
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['src/a.svelte'], decisionsDir: DECISIONS });
  assert.deepStrictEqual(layer.parts, []);
  assert.strictEqual(layer.unreadable.length, 1);
  assert.deepStrictEqual([layer.unreadable[0].role, layer.unreadable[0].rel], ['scoped', `${DECISIONS}/secret.md`]);
  assert.match(layer.unreadable[0].reason, /^OUTSIDE_ROOT: resolves to /);
});

test('a symlinked DESIGN.md is read through the resolved path that was type-checked, never the link', { skip: NO_SYMLINKS }, () => {
  const root = makeRoot({ 'real.md': '# Real\n' });
  const link = path.join(root, 'DESIGN.md');
  fs.symlinkSync(path.join(root, 'real.md'), link);
  const opened = [];
  const fsImpl = { ...fs, readFileSync(p, ...rest) { opened.push(path.basename(String(p))); return fs.readFileSync(p, ...rest); } };
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: [], decisionsDir: null }, { fsImpl });
  assert.deepStrictEqual(opened, ['real.md']);
  assert.deepStrictEqual(layer.parts.map((p) => [p.rel, p.path, p.bytes]), [['DESIGN.md', link, 7]]);
});

test('a decisions dir that is a dangling symlink is unreadable, not missing', { skip: NO_SYMLINKS }, () => {
  const root = makeRoot({ 'docs/design/.keep': '' });
  fs.symlinkSync(path.join(root, 'nowhere'), path.join(root, DECISIONS));
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['x'], decisionsDir: DECISIONS });
  assert.deepStrictEqual(layer.decisionsDir,
    { value: DECISIONS, status: 'unreadable', scanned: 0, reason: 'DANGLING: symlink target does not resolve' });
});

test('decisions dir: the value is joined to the root, so a leading slash still names a root-relative path', () => {
  const root = makeRoot({ [`${DECISIONS}/a.md`]: scoped('["src/**"]') });
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['src/a'], decisionsDir: `/${DECISIONS}` });
  assert.deepStrictEqual(layer.decisionsDir, { value: `/${DECISIONS}`, status: 'ok', scanned: 1 });
});

// ── Excerpt rules

test('excerptOf: a direct caller\'s blank changed entry matches nothing', () => {
  const ex = dd.excerptOf('# One\nalpha\n# Two\nbeta\n', ['', '  ', 'src/beta.svelte']);
  assert.deepStrictEqual(ex.sections, [{ heading: 'Two', start: 3, end: 4, matchedBy: ['src/beta.svelte'] }]);
});

test('frontmatter comment is not a heading', () => {
  const text = '---\n# a comment in the frontmatter\nname: x\n---\n# Real\nbody\n';
  const ex = dd.excerptOf(text, []);
  assert.deepStrictEqual(ex.frontmatter, [1, 4]);
  assert.deepStrictEqual(ex.outline, [{ level: 1, heading: 'Real', start: 5, end: 6 }]);
});

test('fenced heading is not a section', () => {
  const text = '# A\n```\n# not a heading\n```\ntext\n';
  const ex = dd.excerptOf(text, []);
  assert.strictEqual(ex.frontmatter, null);
  assert.deepStrictEqual(ex.outline, [{ level: 1, heading: 'A', start: 1, end: 5 }]);
});

test('heading: ATX only, up to three leading spaces, text trimmed', () => {
  const text = '   ## Spaced   \n    # four spaces is code\n#nospace\n####### seven\nSetext\n======\n';
  assert.deepStrictEqual(dd.excerptOf(text, []).outline, [{ level: 2, heading: 'Spaced', start: 1, end: 6 }]);
});

test('CRLF file measures as its LF text', () => {
  const lf = '---\ncovers: ["a/**"]\n---\n# Checkout\nsrc/checkout.svelte here\n## Other\nnothing\n';
  const crlf = lf.replace(/\n/g, '\r\n');
  const mLf = measured(lf);
  const mCrlf = measured(crlf);
  assert.deepStrictEqual([mCrlf.lines, mCrlf.longestLine], [mLf.lines, mLf.longestLine]);
  assert.strictEqual(mCrlf.bytes, Buffer.byteLength(crlf));
  assert.strictEqual(mCrlf.bytes, mLf.bytes + 7);
  assert.deepStrictEqual(dd.excerptOf(crlf, ['src/checkout.svelte']), dd.excerptOf(lf, ['src/checkout.svelte']));
  assert.deepStrictEqual(dd.excerptOf(lf, ['src/checkout.svelte']).sections,
    [{ heading: 'Checkout', start: 4, end: 7, matchedBy: ['src/checkout.svelte'] }]); // through its `## Other` child
  assert.deepStrictEqual(dd.parseCovers(crlf), { status: 'ok', globs: ['a/**'] });
});

test('section matching: path substring is case-sensitive; the stem is lowercased and word-bounded', () => {
  const text = [
    '# Path exact', 'see src/Checkout.svelte',
    '# Path wrong case', 'see SRC/CHECKOUT.SVELTE/',
    '# Stem upper', 'The CHECKOUT flow.',
    '# Stem prefixed', 'precheckout flow',
    '# Stem suffixed', 'checkout_x flow',
    '# Stem dotted', 'the checkout.',
  ].join('\n') + '\n';
  const ex = dd.excerptOf(text, ['src/Checkout.svelte']);
  assert.deepStrictEqual(ex.sections.map((s) => s.heading), ['Path exact', 'Path wrong case', 'Stem upper', 'Stem dotted']);
  // 'Path wrong case' matches by its stem ("CHECKOUT" lowercased, bounded by '/' and '.'), never by its path.
  // A changed file with no extension: its path ends in its stem, so text running on after the path ('z')
  // fails the stem's boundary and only the case-sensitive path substring can match.
  const pathOnly = dd.excerptOf('# Only path\nsrc/Checkoutz\n# Upper path\nSRC/CHECKOUTZ\n', ['src/Checkout']);
  assert.deepStrictEqual(pathOnly.sections.map((s) => s.heading), ['Only path']);
});

test('longLines: only lines in the frontmatter or a matched section, ascending', () => {
  const long = 'z'.repeat(READ_LINE_CHAR_CAP + 1);
  const atCap = 'z'.repeat(READ_LINE_CHAR_CAP);
  const text = ['---', long, '---', '# Matched', 'alpha.svelte', atCap, long, '# Unmatched', long].join('\n') + '\n';
  assert.deepStrictEqual(dd.excerptOf(text, ['src/alpha.svelte']).longLines, [2, 7]);
});

// #6749 (re-review N1): a single top heading whose intro names the surface must not pull in the whole file —
// only a heading whose own title names it brings its subsections.
test('N1: a top heading matched only by its intro sends its own lines; the titled Checkout sends its subtree', () => {
  const text = [
    '# Design System: Acme', 'The storefront: checkout, cart and account pages.', '',
    '## Colors', 'Blue primaries.',
    '## Checkout', 'Payment form layout.',
    '### Buttons', 'Large.',
    '## Account', 'Plain.',
  ].join('\n') + '\n';
  const changed = 'src/routes/checkout/+page.svelte';
  const ex = dd.excerptOf(text, [changed]);
  assert.deepStrictEqual(ex.sections, [
    { heading: 'Design System: Acme', start: 1, end: 3, matchedBy: [changed] },
    { heading: 'Checkout', start: 6, end: 9, matchedBy: [changed] },
  ]);
  assert.ok(ex.sections.every((s) => !(s.start === 1 && s.end === 11)), 'the excerpt is not the whole file');
});

// #6749 (final review I1): a route file's stem is the framework's, not the surface's.
function routeDesign() {
  return [
    '# Design', 'intro',
    '## Checkout', 'Payment form layout.',
    '### Buttons', 'Primary buttons are blue.',
    '## Cart', 'Cart rows follow the +page.svelte conventions.',
  ].join('\n') + '\n';
}

test('AC2 route path: a +page stem probes its directory, so Checkout and its Buttons are sent and Cart is not', () => {
  const pad = ['## Pad', ...Array(READ_LINE_CAP).fill('filler line')].join('\n') + '\n';
  const root = makeRoot({ 'DESIGN.md': routeDesign() + pad });
  const changed = 'src/routes/checkout/+page.svelte';
  const [part] = dd.resolveDecisionsLayer({ root, changedFiles: [changed], decisionsDir: null }).parts;
  assert.strictEqual(part.delivery, 'excerpts');
  assert.deepStrictEqual(part.excerpt.sections, [{ heading: 'Checkout', start: 3, end: 6, matchedBy: [changed] }]);
  // Every generic stem form, and a multi-dot one, probes the same directory.
  for (const rel of ['src/routes/checkout/+page.server.ts', 'app/checkout/page.tsx', 'pages/checkout/index.vue', 'src/routes/checkout/+layout.svelte', 'app/checkout/_index.tsx']) {
    assert.deepStrictEqual(dd.excerptOf(routeDesign(), [rel]).sections.map((s) => s.heading), ['Checkout'], rel);
  }
});

test('I1: route-group (…) and dynamic […] segments are skipped on the way to the nearest named directory', () => {
  const text = ['# Product', 'Product cards.', '# Shop', 'The shop group.', '# Slug', 'Slug pages.'].join('\n') + '\n';
  const ex = dd.excerptOf(text, ['src/routes/product/(shop)/[slug]/+page.svelte']);
  assert.deepStrictEqual(ex.sections.map((s) => s.heading), ['Product']);
  // A generic stem with no named directory above it probes by its path alone.
  assert.deepStrictEqual(dd.excerptOf('# Index\nindex page\n# Routes\nroutes\n', ['src/routes/+page.svelte']).sections, []);
});

test('I1: a stem of two characters or fewer probes its directory; a three-character stem is still probed', () => {
  const text = ['# AB', 'The ab widget.', '# Checkout', 'Checkout rules.', '# Nav', 'Nav rules.'].join('\n') + '\n';
  assert.deepStrictEqual(dd.excerptOf(text, ['src/checkout/ab.svelte']).sections.map((s) => s.heading), ['Checkout']);
  assert.deepStrictEqual(dd.excerptOf(text, ['src/other/nav.svelte']).sections.map((s) => s.heading), ['Nav']);
});

test('I1: a heading matched by its title pulls in its descendant sections; a matching descendant folds into it', () => {
  const text = [
    '# Top', 'intro',
    '## Checkout', 'checkout rules',
    '### Buttons', 'blue',
    '#### Sizes', 'large',
    '### Links', 'links are underlined',
    '## Cart', 'rows',
  ].join('\n') + '\n';
  const ex = dd.excerptOf(text, ['src/checkout.svelte', 'src/links.svelte']);
  assert.deepStrictEqual(ex.sections, [{ heading: 'Checkout', start: 3, end: 10, matchedBy: ['src/checkout.svelte', 'src/links.svelte'] }]);
  // A heading matched only by its body sends its own lines, never its subtree.
  assert.deepStrictEqual(dd.excerptOf(text, ['src/intro.svelte']).sections, [{ heading: 'Top', start: 1, end: 2, matchedBy: ['src/intro.svelte'] }]);
  // A last section's subtree runs to the end of the file.
  assert.deepStrictEqual(dd.excerptOf(text, ['src/cart.svelte']).sections, [{ heading: 'Cart', start: 11, end: 12, matchedBy: ['src/cart.svelte'] }]);
});

// ── Changed files

test('changed files: a blank or whitespace-only entry is dropped before any other step', () => {
  const big = ['# Unrelated', ...Array(READ_LINE_CAP).fill('filler')].join('\n') + '\n';
  const root = makeRoot({ 'DESIGN.md': big, [`${DECISIONS}/all.md`]: scoped('["**"]') });
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: 'a.svelte\n\n  \n'.split('\n'), decisionsDir: DECISIONS });
  const [design, all] = layer.parts;
  assert.strictEqual(design.delivery, 'excerpts');
  assert.deepStrictEqual(design.excerpt.sections, []);
  assert.deepStrictEqual(all.matched, ['a.svelte']);
  assert.deepStrictEqual(layer.changedOutsideRoot, []);
});

test('changed files: trailing CR trimmed, absolute made root-relative, outside the root listed apart and never matched', () => {
  const parent = scratchDir('design-decisions-parent-');
  const root = makeRoot({ [`${DECISIONS}/all.md`]: scoped('["**"]') }, path.join(parent, 'root'));
  const outside = path.join(parent, 'elsewhere', 'b.svelte');
  const layer = dd.resolveDecisionsLayer({
    root,
    changedFiles: ['src/a.svelte\r', path.join(root, 'src', 'c.svelte'), outside, '../d.svelte'],
    decisionsDir: DECISIONS,
  });
  assert.deepStrictEqual(layer.parts[0].matched, ['src/a.svelte', 'src/c.svelte']);
  assert.deepStrictEqual(layer.changedOutsideRoot, [outside, '../d.svelte']);
});

// ── Decisions dir statuses

test('decisions dir statuses are distinct', () => {
  const parent = scratchDir('design-decisions-dirs-');
  const root = makeRoot({ afile: 'x\n', [`${DECISIONS}/a.md`]: scoped('["src/**"]') }, path.join(parent, 'root'));
  fs.mkdirSync(path.join(parent, 'x'));
  const status = (decisionsDir) => dd.resolveDecisionsLayer({ root, changedFiles: ['src/a'], decisionsDir }).decisionsDir;
  assert.deepStrictEqual(status(null), { value: null, status: 'unset', scanned: 0 });
  assert.deepStrictEqual(status(''), { value: '', status: 'unset', scanned: 0 });
  assert.deepStrictEqual([status('nope').status, status('nope').scanned], ['missing', 0]);
  assert.deepStrictEqual(status('afile'),
    { value: 'afile', status: 'not-a-directory', scanned: 0, reason: 'NOT_A_DIRECTORY: entry type is file' });
  assert.deepStrictEqual(status('nope'),
    { value: 'nope', status: 'missing', scanned: 0, reason: 'ENOENT: no such directory' });
  assert.deepStrictEqual([status('../x').status, status('../x').scanned], ['outside-root', 0]);
  assert.deepStrictEqual(status(DECISIONS), { value: DECISIONS, status: 'ok', scanned: 1 });
});

// ── parseCovers

test('parseCovers: inline, block, scalar, empty, duplicate key, no frontmatter', () => {
  const fm = (body) => `---\n${body}\n---\n# X\n`;
  const ok = { status: 'ok', globs: ['a/**', 'b/*.svelte'] };
  assert.deepStrictEqual(dd.parseCovers(fm('covers: [a/**, "b/*.svelte"]')), ok);
  assert.deepStrictEqual(dd.parseCovers(fm("covers: ['a/**', b/*.svelte]")), ok);
  assert.deepStrictEqual(dd.parseCovers(fm('covers:\n  - a/**\n  - "b/*.svelte"\ntitle: x')), ok);
  assert.deepStrictEqual(dd.parseCovers(fm('covers: src/**')), { status: 'unparseable', reason: 'covers: is not a list' });
  assert.deepStrictEqual(dd.parseCovers(fm('covers: [a/**')), { status: 'unparseable', reason: 'covers: inline list is not closed' });
  assert.deepStrictEqual(dd.parseCovers(fm('covers: []')), { status: 'unparseable', reason: 'covers: is an empty list' });
  assert.deepStrictEqual(dd.parseCovers(fm('covers:\ntitle: x')), { status: 'unparseable', reason: 'covers: is an empty list' });
  assert.deepStrictEqual(dd.parseCovers(fm('covers: [a, ]')), { status: 'unparseable', reason: 'covers: has an empty entry' });
  assert.deepStrictEqual(dd.parseCovers(fm('covers: [a, ""]')), { status: 'unparseable', reason: 'covers: has an empty entry' });
  assert.deepStrictEqual(dd.parseCovers(fm('covers:\n  -\n  - a')), { status: 'unparseable', reason: 'covers: has an empty entry' });
  assert.deepStrictEqual(dd.parseCovers(fm('covers: [a]\ncovers: [b]')), { status: 'unparseable', reason: 'covers: appears more than once' });
  assert.deepStrictEqual(dd.parseCovers('# No frontmatter\ncovers: [a]\n'), { status: 'missing', reason: 'no frontmatter' });
  assert.deepStrictEqual(dd.parseCovers(fm('title: x')), { status: 'missing', reason: 'no covers: key' });
});

// #6749 (final review I2): an entry no glob can match is uncovered — never in parts, never absent.
function coversLayer(files) {
  const root = makeRoot(Object.fromEntries(Object.entries(files).map(([name, body]) => [`${DECISIONS}/${name}`, `---\n${body}\n---\n# D\n`])));
  return dd.resolveDecisionsLayer({ root, changedFiles: ['src/routes/checkout/+page.svelte'], decisionsDir: DECISIONS });
}

test('I2: an entry still starting or ending with a quote after unquoting is uncovered', () => {
  const reason = 'covers: an entry has an unclosed or stray quote';
  const layer = coversLayer({
    'a.md': 'covers:\n  - "src/routes/checkout/**',
    'b.md': 'covers:\n  - src/routes/checkout/**"',
    'c.md': 'covers: ["src/routes/checkout/**]',
    'd.md': 'covers:\n  - "src/routes/checkout/**"x',
  });
  assert.deepStrictEqual(layer.uncovered, ['a.md', 'b.md', 'c.md', 'd.md'].map((n) => ({ rel: `${DECISIONS}/${n}`, reason })));
  assert.deepStrictEqual(layer.parts, []);
});

test('I2: an entry holding an unquoted # comment is uncovered; a # inside quotes is part of the glob', () => {
  const reason = 'covers: an entry holds a # comment, which covers: does not read';
  const layer = coversLayer({
    'a.md': 'covers:\n  - "src/routes/checkout/**" # checkout',
    'b.md': 'covers:\n  - src/routes/checkout/** # checkout',
    'c.md': 'covers:\n  - #src/routes/checkout/**',
    'd.md': 'covers: ["src/routes/checkout/** #x"]',
  });
  assert.deepStrictEqual(layer.uncovered, ['a.md', 'b.md', 'c.md'].map((n) => ({ rel: `${DECISIONS}/${n}`, reason })));
  assert.deepStrictEqual(layer.parts, []);
  assert.deepStrictEqual(dd.parseCovers('---\ncovers: ["src/a #b/**"]\n---\n'), { status: 'ok', globs: ['src/a #b/**'] });
});

test('I2: a # comment on the covers: key line is uncovered with its own reason, not as an unclosed list', () => {
  const reason = 'covers: the key line holds a # comment, which covers: does not read';
  const layer = coversLayer({
    'a.md': 'covers: ["src/routes/checkout/**"] # checkout',
    'b.md': 'covers: # checkout\n  - src/routes/checkout/**',
  });
  assert.deepStrictEqual(layer.uncovered, ['a.md', 'b.md'].map((n) => ({ rel: `${DECISIONS}/${n}`, reason })));
  assert.deepStrictEqual(layer.parts, []);
  assert.deepStrictEqual(dd.parseCovers('---\ncovers: ["src/a/**"\n---\n'), { status: 'unparseable', reason: 'covers: inline list is not closed' });
});

test('I2: an entry using a brace or a comma is uncovered, and the inline split never hides one', () => {
  const reason = 'covers: an entry uses {, } or a comma, which covers: globs do not support';
  const layer = coversLayer({
    'a.md': 'covers: ["src/{checkout,cart}/**"]',
    'b.md': 'covers: [src/{checkout,cart}/**]',
    'c.md': 'covers:\n  - src/routes/{checkout}/**',
    'd.md': "covers:\n  - 'src/routes/checkout/**,src/cart/**'",
  });
  assert.deepStrictEqual(layer.uncovered, ['a.md', 'b.md', 'c.md', 'd.md'].map((n) => ({ rel: `${DECISIONS}/${n}`, reason })));
  assert.deepStrictEqual(layer.parts, []);
});

test('M5: the decisions dir\'s own DESIGN.md is the design part, never an uncovered scoped file', () => {
  const root = makeRoot({
    'docs/design/DESIGN.md': '---\nname: shop\n---\n# Design\n',
    'docs/design/checkout.md': scoped('["src/**"]'),
    'docs/design/README.md': '# How we record decisions\n',
  });
  const layer = dd.resolveDecisionsLayer({ root, changedFiles: ['src/a.svelte'], decisionsDir: 'docs/design' });
  assert.deepStrictEqual(layer.parts.map((p) => [p.role, p.rel]), [['design', 'docs/design/DESIGN.md'], ['scoped', 'docs/design/checkout.md']]);
  assert.deepStrictEqual(layer.uncovered, [{ rel: 'docs/design/README.md', reason: 'no frontmatter' }]);
  assert.deepStrictEqual(layer.decisionsDir, { value: 'docs/design', status: 'ok', scanned: 2 });
});

// ── #6749 review fixes

test('covers: a blank or comment line inside a block list keeps every later glob', () => {
  for (const between of ['  # more', '']) {
    const content = `---\ncovers:\n  - src/a/**\n${between}\n  - src/b/**\ntitle: t\n---\n# D\n`;
    assert.deepStrictEqual(dd.parseCovers(content), { status: 'ok', globs: ['src/a/**', 'src/b/**'] }, JSON.stringify(between));
  }
});

test('covers: a ? or a root-anchored entry is refused, never kept as a glob that matches nothing', () => {
  assert.strictEqual(dd.parseCovers(scoped('["src/a?.svelte"]')).status, 'unparseable');
  assert.strictEqual(dd.parseCovers(scoped('["/src/a/**"]')).status, 'unparseable');
  assert.strictEqual(dd.parseCovers(scoped('["./src/a/**"]')).status, 'unparseable');
  // A `[param]` directory is a literal path segment, which globToRegExp matches: kept.
  assert.deepStrictEqual(dd.parseCovers(scoped('["src/routes/[slug]/**"]')), { status: 'ok', globs: ['src/routes/[slug]/**'] });
});

test('covers: every refused form really is unmatchable under globToRegExp, so a grammar change fails here', () => {
  const { globToRegExp } = require('../../../plugin/bin/lib/issues/blast-radius');
  // Each refused glob beside the repo-relative path it was meant to match.
  for (const [glob, meant] of [
    ['src/{a,b}/**', 'src/a/x.svelte'],
    ['src/a?.svelte', 'src/ab.svelte'],
    ['/src/a/**', 'src/a/x.svelte'],
    ['./src/a/**', 'src/a/x.svelte'],
  ]) {
    assert.strictEqual(globToRegExp(glob).test(meant), false, glob);
  }
});

test('excerpts: a file with no heading (an over-budget sidecar) is sent whole as Read-sized pages', () => {
  const json = `{${Array.from({ length: 3000 }, (_, i) => `\n  "k${i}": ${i},`).join('')}\n  "long": "${'z'.repeat(3000)}"\n}\n`;
  const root = makeRoot({ '.impeccable/design.json': json });
  const [part] = dd.resolveDecisionsLayer({ root, changedFiles: ['src/a.svelte'], decisionsDir: null }).parts;
  assert.strictEqual(part.role, 'sidecar');
  assert.strictEqual(part.delivery, 'excerpts');
  assert.deepStrictEqual(part.excerpt.outline, []);
  const { sections, longLines } = part.excerpt;
  assert.deepStrictEqual(sections.map((s) => [s.start, s.end]), [[1, 2000], [2001, part.lines]]);
  assert.ok(sections.every((s) => s.matchedBy.length === 0));
  assert.deepStrictEqual(longLines, [3002]);
});
