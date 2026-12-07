'use strict';
// The engine's word (#6807): a `word` event that says the engine's version and what it knows. The loop writes it at
// most once a minute when it has written nothing else, and once at the first pass of each `engine run` process, so a reader of events.jsonl always sees a recent line from a
// live engine. What the hub can rely on:
// - The time of a machine's last word is the `at` of its newest event of any kind; its version and its list are those of its newest `word` event.
// - A `word` event is written at the first pass of every `engine run` process, and the version and the list change only when the process is restarted onto other code, so the newest `word` event holds the running engine's version and list whatever was written after it.
// - Between turns, a running loop writes some event at least every 90 s.
// - During a worker turn of an engine whose list does not hold `answers-while-working`, there is no word until the turn returns; that engine reads answers between jobs.
// - One engine writes a folder's `events.jsonl` at a time, so the event needs no engine id.
const events = require('./events');
const files = require('./files');

// Empty until a rule is added here with its name; word.test.js pins the names.
const KNOWS = Object.freeze([]);
const WORD_EVERY_MS = 60000;

function sayWord({ dir, now, account, first = false, knows = KNOWS, version = files.engineVersion() }) {
  const nowMs = files.msOf(now);
  const seen = events.newestEvents(dir)
    .map((e) => ({ kind: e.kind, ms: Date.parse(e.at) }))
    .filter((e) => e.ms <= nowMs);
  let write;
  if (first) {
    const wordMs = Math.max(-Infinity, ...seen.filter((e) => e.kind === 'word').map((e) => e.ms));
    write = !(nowMs - wordMs < WORD_EVERY_MS);
  } else {
    const newest = Math.max(-Infinity, ...seen.map((e) => e.ms));
    write = seen.length === 0 || nowMs - newest >= WORD_EVERY_MS;
  }
  if (!write) return { written: false };
  events.appendEvent({ dir, event: { kind: 'word', repo: null, item: null, version, knows }, now, account });
  return { written: true };
}

module.exports = { KNOWS, WORD_EVERY_MS, sayWord };
