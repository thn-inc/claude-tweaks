'use strict';
// #5119: the env for a verify.js child whose test exercises the machine-wide suite slot. This
// suite runs under tools/run-tests.js, which sets CT_TEST_SUITE_SLOT_HELD=1 (and may set
// CT_TEST_WORKERS) for everything it spawns — inherited, a child takes no slot and the test proves
// nothing. Both are stripped, the slot-count knobs (CT_TEST_SUITE_SLOTS, CT_TEST_SUBSET_SLOTS and,
// since #5761, CT_TEST_QUICK_SLOTS) and NODE_TEST_CONTEXT with them (a nested
// `node --test` would otherwise run its files bare), and CT_TEST_SUITE_SLOT_DIR points at the
// test's own `dir`, never the real machine-wide one. CT_LANE_HOME and CT_LANE_TMP (#6860) point at private
// paths under `dir` that are never created, so the heavy-run lane reads as mode off and a child on a machine whose
// real lane is holding still takes its slot; mode off creates nothing, so a test's readdirSync(dir) is unchanged.
// `extra` is applied last.
const path = require('path');

function slotEnv(dir, extra = {}, base = process.env) {
  const env = {
    ...base, CT_TEST_SUITE_SLOT_DIR: dir, CT_LANE_HOME: path.join(dir, 'lane-home'), CT_LANE_TMP: path.join(dir, 'lane-tmp'),
  };
  for (const key of ['CT_TEST_SUITE_SLOT_HELD', 'CT_TEST_WORKERS', 'CT_TEST_SUITE_SLOTS', 'CT_TEST_SUBSET_SLOTS', 'CT_TEST_QUICK_SLOTS', 'NODE_TEST_CONTEXT']) {
    delete env[key];
  }
  return { ...env, ...extra };
}

module.exports = { slotEnv };
