'use strict';
// The caller's release (#7015): what the door reads about the build that is running. The files are the ones beside this
// module (plugin/engine/scored.json, bar.json), never main's, and the door reads the release only through its argument,
// so a test hands it any release. Nothing here throws for the two JSON files: one that cannot be read is no stamp, no bar.
const fs = require('node:fs');
const path = require('node:path');
const shapes = require('./shapes');
const stamps = require('./stamps');
const sandbox = require('./sandbox');

const ENGINE_DIR = path.join(__dirname, '..', '..', '..', 'engine');

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { error: err.message };
  }
}

// { process?, engineDir? } -> { process, stamps, bar, protectedNames }
function loadRelease({ process: given, engineDir = ENGINE_DIR } = {}) {
  const stampText = readText(path.join(engineDir, 'scored.json'));
  const barText = readText(path.join(engineDir, 'bar.json'));
  const bar = typeof barText === 'string' ? stamps.readBar(barText) : { ok: false };
  return {
    process: given === undefined ? shapes.loadProcess() : given,
    stamps: typeof stampText === 'string' ? stamps.readStamps(stampText) : { ok: false, error: stampText.error },
    bar: bar.ok ? bar.bar : null,
    protectedNames: sandbox.PROTECTED_NAMES,
  };
}

module.exports = { loadRelease };
