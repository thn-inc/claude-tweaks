'use strict';
// The engine's word (#6807): a `word` event that says the engine's version and what it knows. The loop writes it at
// most once a minute when it has written nothing else, and at the first pass of each `engine run` process unless a word under a minute old already says
// the same version and list, so a reader of events.jsonl always sees a recent line from a live engine. What the hub can rely on:
// - The time of a machine's last word is the `at` of its newest event of any kind; its version and its list are those of its newest `word` event.
// - A `word` event is written at the first pass of every `engine run` process unless a word under a minute old already carries the same version and
//   list (a restart onto the same code within the minute adds no second word; a restart onto other code says its version at once), and the version and the list change only when the process is restarted onto other code, so the newest `word` event holds the running engine's version and list whatever was written after it.
// - Between turns, a running loop writes some event at least every 90 s.
// - During a worker turn of an engine whose list does not hold `answers-while-working`, there is no word until the turn returns; that engine reads answers between jobs.
// - One engine writes a folder's `events.jsonl` at a time, so the event needs no engine id.
const events = require('./events');
const files = require('./files');
const { RULE } = require('./stand-in');
const deputy = require('./deputy-rule');
const branches = require('./branches-rule');

// Entries are added by the part that adds the behavior, under the name docs/engine-files.md fixes for it; word.test.js pins the names.
const KNOWS = Object.freeze([Object.freeze({ name: 'questions-carry-answers' }), Object.freeze({ name: 'answers-while-working' }), Object.freeze({ name: 'run-again' }), Object.freeze({ name: 'settings-issue' }), Object.freeze({ name: 'clean-accepts', rule: RULE.number }), Object.freeze({ name: 'deputy', rule: deputy.RULE }), Object.freeze({ name: 'set-aside' }), Object.freeze({ name: 'priority-first' }), Object.freeze({ name: 'questions-carry-card' }), Object.freeze({ name: 'deputy-drafts' }), Object.freeze({ name: 'count-mark' }), Object.freeze({ name: 'branches-up-to-date', rule: branches.RULE.number })]);
const WORD_EVERY_MS = 60000;

function sayWord({ dir, now, account, first = false, knows = KNOWS, version = files.engineVersion() }) {
  const nowMs = files.msOf(now);
  const seen = events.newestEvents(dir)
    .map((e) => ({ ...e, ms: Date.parse(e.at) }))
    .filter((e) => e.ms <= nowMs);
  let write;
  if (first) {
    // Only words count here, not other events: a busy engine still says its version at the first pass. The newest word under a
    // minute old holds that back only when it already says this process's version and list.
    const last = seen.filter((e) => e.kind === 'word').reduce((a, e) => (!a || e.ms >= a.ms ? e : a), null);
    write = !last || nowMs - last.ms >= WORD_EVERY_MS || last.version !== version || JSON.stringify(last.knows) !== JSON.stringify(knows);
  } else {
    // Every event counts here, the engine's own included: a pass that wrote an event resets the quiet minute.
    const newest = Math.max(-Infinity, ...seen.map((e) => e.ms));
    write = seen.length === 0 || nowMs - newest >= WORD_EVERY_MS;
  }
  if (!write) return { written: false };
  events.appendEvent({ dir, event: { kind: 'word', repo: null, item: null, version, knows }, now, account });
  return { written: true };
}

module.exports = { KNOWS, WORD_EVERY_MS, sayWord };
