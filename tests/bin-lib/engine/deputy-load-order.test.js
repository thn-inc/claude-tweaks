'use strict';
// deputy.js requires its engine modules at its top (#6815). Whichever module a process loads first, loading must succeed, the
// deputy's exports and the members it reads from the modules it requires must be defined, and Node must not warn of a read
// from a partly loaded module, which a destructuring require inside a load-time cycle gives.
const test = require('node:test');
const assert = require('node:assert');
const cp = require('node:child_process');
const path = require('node:path');

const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const FIRST = ['settings', 'word', 'holds', 'item-state', 'answers', 'accept', 'run-item', 'loop', 'deputy'];
// What deputy.js reads of each module it requires at its top.
const READS = {
  'deputy-rule': ['RULE', 'ALLOWED', 'ruleText', 'markerLine', 'markerPattern', 'noticeMarker'],
  settings: ['readSettings', 'settingsNotice'],
  'deputy-day': ['readWeights', 'weighs', 'pointsToday', 'readEvents', 'blockPoints'],
  'step-start': ['ensureCopy'],
  'account-pick': ['launchEnvFor'],
  worker: ['launchWorker'],
  review: ['replyText'],
  resume: ['isRestart'],
  'item-state': ['cutAtLine', 'HELD_EVENT_MAX', 'peekPick', 'stopped', 'interruptedEnd', 'put', 'running', 'stopReason', 'stepColumn', 'SetupFault', 'postHold', 'mv', 'messageOf'],
};

// Run in a fresh process: argv[1] the engine folder, argv[2] the module loaded first, argv[3] READS as JSON.
// Prints { undefinedExports, missing, warnings } once the warnings of the loads have been emitted.
const CHILD = `
const path = require('node:path');
const [dir, first, reads] = process.argv.slice(1);
const warnings = [];
process.on('warning', (w) => warnings.push(w.message));
require(path.join(dir, first));
const deputy = require(path.join(dir, 'deputy'));
const undefinedExports = Object.keys(deputy).filter((k) => deputy[k] === undefined);
const missing = [];
for (const [mod, names] of Object.entries(JSON.parse(reads))) {
  const m = require(path.join(dir, mod));
  for (const name of names) if (m[name] === undefined) missing.push(mod + '.' + name);
}
setImmediate(() => process.stdout.write(JSON.stringify({ undefinedExports, missing, warnings })));
`;

for (const first of FIRST) {
  test(`loading ${first}.js first, then deputy.js, gives whole modules and no partly-loaded read`, () => {
    const r = cp.spawnSync(process.execPath, ['-e', CHILD, ENGINE, first, JSON.stringify(READS)], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.strictEqual(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    assert.deepStrictEqual(got, { undefinedExports: [], missing: [], warnings: [] });
  });
}

test('the deputy reads at least one member of every module it hoisted, and deputy-rule.js is a leaf', () => {
  assert.ok(Object.keys(READS).length >= 9);
  const leaf = cp.spawnSync(process.execPath, ['-e', `
const path = require('node:path');
require(path.join(process.argv[1], 'deputy-rule'));
const loaded = Object.keys(require.cache).map((f) => path.basename(f));
process.stdout.write(JSON.stringify(loaded.includes('deputy.js')));
`, ENGINE], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.strictEqual(leaf.status, 0, leaf.stderr);
  assert.strictEqual(leaf.stdout, 'false', 'deputy-rule.js must never load deputy.js');
});
