'use strict';
// A suite that drives a `gh api` read now routed through plugin/bin/lib/gh-cache/
// (conditional GETs, repository identity) with a fake gh must call
// isolateGhCache(t) first: otherwise the default getter resolves the checkout's
// real origin and reads or writes the machine-wide cache (~/.claude-tweaks/gh-cache),
// and sends `-i` argv a fake gh does not answer. tools/run-tests.js sets the same
// switch for every file it runs, so this keeps a direct `node --test <file>` equal.

// CT_GH_CACHE_DIR=off (a relative value) switches the cache off for the test;
// the prior value is restored when the test ends. Child processes the test
// spawns inherit it through process.env.
function isolateGhCache(t) {
  const prior = process.env.CT_GH_CACHE_DIR;
  process.env.CT_GH_CACHE_DIR = 'off';
  t.after(() => {
    if (prior === undefined) delete process.env.CT_GH_CACHE_DIR;
    else process.env.CT_GH_CACHE_DIR = prior;
  });
}

// The same switch for a whole file: a before/after hook pair, for a suite whose tests nearly all
// reach a migrated read (or whose helper builds the deps). Call once at the top level of the file.
function isolateGhCacheForFile() {
  const { before, after } = require('node:test');
  let prior;
  before(() => { prior = process.env.CT_GH_CACHE_DIR; process.env.CT_GH_CACHE_DIR = 'off'; });
  after(() => {
    if (prior === undefined) delete process.env.CT_GH_CACHE_DIR;
    else process.env.CT_GH_CACHE_DIR = prior;
  });
}

module.exports = { isolateGhCache, isolateGhCacheForFile };
