'use strict';
// What the Build and Review steps share in assembling a worker's input (#6384, #6385): the brief's {token} fill, the
// material's limits and its sections, and the setup-fault result a launch returns.
//
// Material is an object by kind (the kinds of the step's `material` in the process data). A value is a string, or an
// array of strings and `{ read, text }` documents. A cut kind is cut to its last `limit` characters (an `order` keeps its first `limit`) after a first line
// saying how much was cut (a `failing-output` that holds failure blocks is cut to those blocks first, then the tail);
// any other kind over its limit refuses the visit before a worker starts.
const files = require('./files');
const { leadWithFailures, isBannerLine: isFailingBanner } = require('./failing-output');

// Kinds that are cut, not refused: the end of a failing output or of an earlier try is what matters; an order keeps its head, where its aim is. A kind is cut only
// where the step has a limit for it.
const CUT_KINDS = Object.freeze(['failing-output', 'earlier-try', 'order']);
const HEADINGS = Object.freeze({ order: 'The order this part belongs to' });
const TOKEN = /\{([^{}]*)\}/g;

const { printable, collapse } = files;

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const itemsOf = (v) => (Array.isArray(v) ? v : [v]);
const textOf = (item) => (item !== null && typeof item === 'object' ? String(item.text === undefined || item.text === null ? '' : item.text) : String(item));
const sizeOf = (v) => itemsOf(v).reduce((n, item) => n + textOf(item).length, 0);

// -> { ok, over: [{ kind, size, limit }] }; a kind that is cut is never over, and a kind the step has no limit for is over 0.
function checkLimits(material, limits) {
  const over = [];
  for (const [kind, value] of Object.entries(material || {})) {
    if (isEmpty(value)) continue;
    if (CUT_KINDS.includes(kind) && kind in limits) continue;
    const size = sizeOf(value);
    const limit = kind in limits ? limits[kind] : 0;
    if (size > limit) over.push({ kind, size, limit });
  }
  return { ok: over.length === 0, over };
}

// A cut kind as its last `limit` characters under a first line that says how many were cut; a `failing-output` with a
// failure block keeps its failure blocks first (failing-output.js), and with none is cut like any other kind.
function cutTail(kind, value, limit) {
  const text = itemsOf(value).map(textOf).join('\n\n');
  if (text.length <= limit) return { text, size: text.length };
  if (kind === 'failing-output') {
    let led = null;
    try {
      led = leadWithFailures(text, limit);
    } catch { /* the lead is a help: the tail cut below stands in */ }
    if (led !== null) return { text: led, size: led.length };
  }
  if (kind === 'order') {
    return { text: `[order: the last ${text.length - limit} characters are cut; the first ${limit} follow]\n${text.slice(0, limit)}`, size: limit };
  }
  const tail = text.slice(-limit);
  return { text: `[${kind}: the first ${text.length - limit} characters are cut; the last ${limit} follow]\n${tail}`, size: tail.length };
}

// Whether a line is one the engine wrote when it cut a kind (the line above, or one of failing-output.js' banners), never a line of the material.
const isBannerLine = (line) => /^\[(?:[a-z-]+: the first \d+ characters are cut; the last \d+ follow|order: the last \d+ characters are cut; the first \d+ follow)\]$/.test(String(line).trim()) || isFailingBanner(line);

const renderItem = (item) => (item !== null && typeof item === 'object' && typeof item.read === 'string' ? `#### ${printable(item.read)}\n${textOf(item)}` : textOf(item));

function fillBrief(brief, values) {
  const unknown = [...String(brief).matchAll(TOKEN)].map((m) => m[1]).find((k) => !Object.hasOwn(values, k));
  if (unknown !== undefined) throw new Error(`the brief holds an unknown {${unknown}}`);
  return String(brief).replace(TOKEN, (_, k) => String(values[k]));
}

// The material sections of an input, in the order of the step's limits: a cut kind as its tail, any other whole.
// -> { sections: string[], sizes: { kind: size } }
function materialSections({ limits, material }) {
  const sections = [];
  const sizes = {};
  for (const kind of Object.keys(limits)) {
    const value = material[kind];
    if (isEmpty(value)) continue;
    if (CUT_KINDS.includes(kind)) {
      const cut = cutTail(kind, value, limits[kind]);
      sections.push(`### ${HEADINGS[kind] || kind}\n${cut.text}`);
      sizes[kind] = cut.size;
    } else {
      sections.push(`### ${HEADINGS[kind] || kind}\n${itemsOf(value).map(renderItem).join('\n\n')}`);
      sizes[kind] = sizeOf(value);
    }
  }
  return { sections, sizes };
}

function setup(detail, extra = {}) { return { setupFault: true, detail: collapse(detail, 400), ...extra }; }

module.exports = { CUT_KINDS, itemsOf, isEmpty, renderItem, checkLimits, fillBrief, materialSections, setup, isBannerLine };
