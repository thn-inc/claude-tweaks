'use strict';
// What run-item.test.js and its sibling suites (run-item-base-compare, run-item-update-from-main, run-item-base-kills) share:
// the runner shortcut, the worker's edit, the event shorthands, and the helpers the base comparison's tests build on.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { world, runWith, cardText, SLUG } = require('./engine-world');

const go = (w, extra) => runWith(w, runItem, extra);
const edit = (text = 'x', card = cardText('done')) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card });
const sig = (e) => `${e.kind}:${e.station || ''}.${e.step || ''}${e.try !== undefined ? `#${e.try}` : ''}${e.reason ? `:${e.reason}` : ''}${e.outcome ? `=${e.outcome}` : ''}`;
const seq = (w) => w.events().map(sig);
const kinds = (w) => w.events().map((e) => e.kind);
const secondEngine = (w, pid = 5252) => { w.pid = pid; };
const SETUP_SCOPE = `setup:${SLUG}#7`;

const failedOut = (output) => ({ result: { outcome: 'failed', output } });
const waitingEvents = (w) => w.events().filter((e) => e.kind === 'waiting');

// A commit on the default branch (the same four lines merge.test.js has): what a fix that landed on main looks like.
function trunkCommit(w, file = null, text = 'elsewhere\n') {
  if (file) { fs.mkdirSync(path.dirname(path.join(w.seed, file)), { recursive: true }); fs.writeFileSync(path.join(w.seed, file), text); w.sh(w.seed, 'add', '-A'); }
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  return w.remoteBranch('trunk');
}
// A run that ends where Test has passed, before Review starts.
const afterTest = (s, cp) => (checkpoint.phaseOf(cp) === 'review' ? { end: 'tested', reason: null } : null);
const goTest = (w, extra = {}) => go(w, { ...extra, deps: { beforeStep: afterTest, ...(extra.deps || {}) } });
// The item at its red-base wait (AC1).
async function redBaseWait(t) {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(w.cp().baseRed);
  // the repository's failing state, which the Test step starts (#7000), holds no step while it stands: its end by a pass is the engine's retry, so these tests, which are about the item's own Test, start after it
  require(path.join(LIB, 'engine', 'base-state')).clearFailing(w.dir, SLUG);
  return w;
}

module.exports = { go, edit, sig, seq, kinds, secondEngine, SETUP_SCOPE, failedOut, waitingEvents, trunkCommit, afterTest, goTest, redBaseWait };
