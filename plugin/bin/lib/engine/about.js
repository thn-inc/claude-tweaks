'use strict';
// The `about` object a `held` event carries beside its question block (#6954): the item's title, four lines of the worker's
// handoff card, the worker's own suggested reading on a gap hold, and the reviewer's open note on an acceptance.
//
// `about` is UNTRUSTED DISPLAY TEXT: a worker's and a reviewer's words and an issue's title. The engine derives no answer, rule,
// mark or action from it, and a reader draws it as text. It must never be put on the hub's wire allow-list (ENGINE_WIRE_STRINGS
// and its sibling lists in thn-inc/dispatch): that would send those words to a hub-role instance; the pin is the hub part's.
// It sits beside the question block, not in it, because the block is the engine's own words, which the hub reads as trusted
// labels and answers.
//
// On the event the texts are scrubbed of this machine's paths and otherwise as written (line breaks kept); the posted question
// carries the same words through passageLines, which neutralizes them one line each (holds.modelText). The stand-in's comment
// (accept.js) deliberately leaves out the worker's Open and Status lines; only the posted question carries them.

const checkpoint = require('./checkpoint');
const { CARD_LABELS, CARD_STATUSES, cardOpenReading } = require('./shapes');
const holds = require('./holds');
const { redactOrWithhold } = require('../walkthrough/redact');

const TITLE_MAX = 256;
const TEXT_MAX = 2000;
// The hub stores no engine event line over 65,536 bytes (ENGINE_EVENT_LINE_MAX_BYTES in thn-inc/dispatch); withAbout leaves
// `about` off whole when the line would pass LINE_MAX.
const LINE_MAX = 60000;
const CARD_LIMIT_FALLBACK = 4000;

// What checkpoint.move adds to an event (completeEvent, then JSON): the bytes `about` must leave free under LINE_MAX. Largest
// forms, with the key, the colon and the comma of each member counted:
//   v        "v":N                            a small integer                                            ~10
//   key      "key":"<16 hex>"                 files.hex(8)                                               ~26
//   at       "at":"<ISO instant>"             24 characters                                              ~31
//   repo     "repo":"owner/name"              at most 140 characters (the slug), no escapes in a slug    ~150
//   item     "item":N                         an issue number, at most 16 digits                         ~26
//   order    "order":N or null                an integer, at most 16 digits                              ~27
//   account  "account":"<name>"               a config folder's name, at most 255 (a file name's limit)  ~268
// Their sum is about 540 bytes, with the braces and the kind and station members the caller already has in `event`; 1024 stays
// above it. A test builds the largest envelope those bounds allow and holds it under ENVELOPE_ROOM.
const ENVELOPE_ROOM = 1024;

const BOM = /^\uFEFF/;
const LABEL_KEYS = Object.freeze({ 'Did:': 'did', 'Changed:': 'changed', 'Decided:': 'decided', 'Open:': 'open' });
const labelOf = (line) => CARD_LABELS.find((l) => line.startsWith(l)) || null;
const linesOf = (text) => String(text).replace(BOM, '').split(/\r?\n/);

// Each label's text: the rest of its line and every line after it up to the next line that starts with any card label,
// trimmed, joined by \n. A label seen twice keeps its first text. `status` is the rest of the LAST STATUS: line, as cardResult reads it.
function cardSections(text) {
  const out = {};
  let key = null;
  let body = [];
  const close = () => { if (key !== null) out[key] = body.join('\n').trim(); key = null; body = []; };
  let status = null;
  for (const line of linesOf(text)) {
    const label = labelOf(line);
    if (!label && key === 'open' && line.startsWith('Needs:')) close(); // the card's Needs: line is not part of Open:
    if (label) {
      close();
      if (label === 'STATUS:') status = line.slice(label.length).trim();
      const name = LABEL_KEYS[label];
      if (name && !(name in out)) { key = name; body = [line.slice(label.length)]; }
    } else if (key !== null) body.push(line);
  }
  close();
  if (status !== null) out.status = status;
  return out;
}

// The worker's suggested reading: after `Reading:` inside Open: and the lines that wrap after it up to STATUS:, as cardResult
// finds it (shapes.cardOpenReading), but whole: aboutOf scrubs and redacts it, then cuts it at TEXT_MAX.
function cardReading(text) {
  const open = cardOpenReading(linesOf(text));
  if (open === null || open.at < 0) return null;
  const { section, at } = open;
  const joined = [section[at].replace(/^\s*Reading:\s*/i, ''), ...section.slice(at + 1)].join(' ').replace(/\s+/g, ' ').trim();
  return joined === '' ? null : joined;
}

const oneLine = (t) => String(t).replace(/\s+/g, ' ').trim();

// The first n code units of t, stepping back one when the cut would end on a high surrogate (never half an astral character).
const cut = (t, n) => {
  if (t.length <= n) return t;
  const end = (t.charCodeAt(n - 1) & 0xFC00) === 0xD800 ? n - 1 : n;
  return t.slice(0, end);
};

// -> { title, card, reading?, reviewerNote?, openNotes? }, or { unreadable: true } when the saved card cannot be read (a marker,
// never written to an event). `startCard` is the card the Build try started from (step-start writes it back before every try):
// a saved card equal to it is not what the worker left, so card is null.
function aboutOf(s, { gap = false, notes = null, startCard = null } = {}) {
  let cardText;
  try { cardText = checkpoint.readCard(s.itemDir); } catch { return { unreadable: true }; }
  let admit = null;
  try { admit = checkpoint.readAdmit(s.itemDir); } catch { /* no title then */ }
  const limit = (s.proc && s.proc.handoffCard) || CARD_LIMIT_FALLBACK;
  const ev = (t) => cut(redactOrWithhold(s.scrub(String(t))).text, limit);
  const rawTitle = admit && admit.issue && typeof admit.issue.title === 'string' ? admit.issue.title : '';
  const about = { title: cut(oneLine(redactOrWithhold(s.scrub(rawTitle)).text), TITLE_MAX), card: null };
  if (cardText !== null && !(typeof startCard === 'string' && cardText === startCard)) {
    const sections = cardSections(cardText);
    const card = {};
    for (const key of ['did', 'decided', 'open']) {
      const t = key in sections ? ev(sections[key]) : '';
      if (t !== '') card[key] = t;
    }
    if (CARD_STATUSES.includes(sections.status)) card.status = sections.status;
    about.card = card;
    if (gap) {
      const reading = cardReading(cardText);
      const t = reading === null ? '' : cut(ev(reading), TEXT_MAX);
      if (t !== '') about.reading = t;
    }
  }
  if (Array.isArray(notes) && notes.length > 0) {
    const lines = notes.map((n) => cut(oneLine(ev(n)), TEXT_MAX)).filter((n) => n !== '');
    const kept = [];
    for (const line of lines) {
      if ([...kept, line].join('\n').length > TEXT_MAX) break;
      kept.push(line);
    }
    if (kept.length > 0) { about.reviewerNote = kept.join('\n'); about.openNotes = notes.length; }
  }
  return about;
}

// The passage's labels, in the order the posted question prints them.
const PASSAGE_LABELS = Object.freeze({ did: 'Did', decided: 'Decided', open: 'Open', status: 'Status' });

// The worker's passage of the posted question, one line each, every text through holds.modelText.
function passageLines(about) {
  if (about.unreadable) return ["The worker's card could not be read."];
  if (about.card === null) return ['The worker left no card.'];
  const lines = ["What the worker left (its own words, not checked):"];
  for (const [key, label] of Object.entries(PASSAGE_LABELS)) {
    if (key in about.card) lines.push(`  ${label}: ${holds.modelText(about.card[key])}`);
  }
  // a card whose labels all read empty, or whose STATUS is none of the three: the heading alone would read as a cut passage
  if (lines.length === 1) lines.push('  (the card holds none of Did, Decided, Open or Status)');
  if ('reading' in about) lines.push(`  The worker's reading: ${holds.modelText(about.reading)}`);
  return lines;
}

// The event with `about`, or the event as it is when about is the unreadable marker or the line would not stay under LINE_MAX.
function withAbout(event, about) {
  if (!about || about.unreadable) return event;
  const out = { ...event, about };
  return Buffer.byteLength(JSON.stringify(out)) + ENVELOPE_ROOM > LINE_MAX ? event : out;
}

module.exports = { TITLE_MAX, TEXT_MAX, LINE_MAX, ENVELOPE_ROOM, cardSections, cardReading, aboutOf, passageLines, withAbout };
