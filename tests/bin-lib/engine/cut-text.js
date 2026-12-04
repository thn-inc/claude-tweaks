'use strict';
// A literal mirror of the engine's `files.collapse` cut, for the inputs these tests build (paths, no runs of spaces):
// text longer than `max` becomes its first max - 3 characters and '...'. `max` is always passed as a literal, so the
// test states the product's cap itself instead of reading it back from the code under test.

function cut(text, max) {
  return text.length <= max ? text : text.slice(0, max - 3) + '...';
}

module.exports = { cut };
