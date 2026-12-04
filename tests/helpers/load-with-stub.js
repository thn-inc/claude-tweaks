'use strict';
// Loads a module fresh with some of its requires replaced by stubs, through require.cache; the cache is put back as it was.
// `stubs` maps a module's absolute path to the exports it should see.
const path = require('node:path');

function loadWithStub(modulePath, stubs) {
  const target = require.resolve(modulePath);
  const resolved = Object.entries(stubs).map(([p, exports]) => [require.resolve(p), exports]);
  const keys = [target, ...resolved.map(([k]) => k)];
  const saved = new Map(keys.map((k) => [k, require.cache[k]]));
  try {
    for (const [k, exports] of resolved) {
      require.cache[k] = { id: k, filename: k, loaded: true, exports, children: [], paths: [path.dirname(k)] };
    }
    delete require.cache[target];
    return require(target);
  } finally {
    for (const [k, v] of saved) {
      if (v) require.cache[k] = v;
      else delete require.cache[k];
    }
  }
}

module.exports = { loadWithStub };
