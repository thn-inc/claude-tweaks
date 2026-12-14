'use strict';
// review-read (#7024): the sizing failure that is not a material over its limit is a SizingError, whatever was thrown.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const shapes = require(path.join(LIB, 'shapes'));
const { sizeRead, SizingError } = require(path.join(LIB, 'review-read'));

const proc = shapes.loadProcess();
const change = { pieces: [{ path: 'a.js', text: 'diff --git a/a.js b/a.js\n' }], over: [], files: 1 };

test('a brief that cannot be read is a SizingError with the failure as its message', () => {
  const noBrief = JSON.parse(JSON.stringify(proc));
  noBrief.stations.review.find((st) => st.step === 'read').brief = 'no-such-brief';
  assert.throws(() => sizeRead({ proc: noBrief, plan: '{}', slot: '#1 t', change }), (err) => err instanceof SizingError && /no-such-brief/.test(err.message));
});

test('a thrown value that is not an object is a SizingError too, never propagated raw', () => {
  const real = fs.readFileSync;
  fs.readFileSync = () => { throw 'plain string'; };
  try {
    assert.throws(() => sizeRead({ proc, plan: '{}', slot: '#1 t', change }), (err) => err instanceof SizingError && err.message === 'plain string' && err.cause === 'plain string');
  } finally { fs.readFileSync = real; }
});
