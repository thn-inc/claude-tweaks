'use strict';
// The engine's word (#6807): a `word` event that says the engine's version and what it knows. The loop writes it at
// most once a minute when it has written nothing else, so a reader of events.jsonl always sees a recent line from a
// live engine. What a reader may rely on:
//   - `version` is the plugin version the engine runs; `knows` lists named rules the engine applies, each `{name, rule?}`.
//   - A name is added, never renamed or removed; a name's absence means the engine predates that rule.
//   - A word has no repository and no item (repo and item are null).
//   - A word is written only when the newest line in the log is a minute old or older, so it is not a heartbeat of its own.
const events = require('./events');
const files = require('./files');

// Empty until a rule is added here with its name; word.test.js pins the names.
const KNOWS = Object.freeze([]);
const WORD_EVERY_MS = 60000;

function sayWord({ dir, now, account, first = false, knows = KNOWS, version = files.engineVersion() }) {
  const nowMs = files.msOf(now);
  const seen = events.newestEvents(dir)
    .map((e) => ({ kind: e.kind, ms: Date.parse(e.at) }))
    .filter((e) => !Number.isNaN(e.ms) && e.ms <= nowMs);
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
